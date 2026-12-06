import { createReadStream, createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { pipeline } from 'node:stream/promises'

import {
  MediaError,
  isMediaKind,
  type ListOptions,
  type MediaKind,
  type MediaSourceAdapter,
  type SortBy,
  type SortOrder,
} from '@media-shelf/adapter-core'
import type { FastifyInstance, FastifyRequest } from 'fastify'

import type { Config } from './config.js'
import { decorateItem, decoratePage } from './decorate.js'
import type { AdapterFor } from './sources.js'
import type { Signer } from './sign.js'
import { ticketTtl, type TicketService } from './tickets.js'

interface SourceParams {
  sid: string
}

interface ItemParams extends SourceParams {
  id64: string
}

const PREVIEW_LIMIT = 512 * 1024
const SORTS: SortBy[] = ['name', 'updatedAt', 'takenAt', 'bytes']

function decodeId(id64: string): string {
  try {
    return Buffer.from(id64, 'base64url').toString('utf8')
  } catch {
    throw new MediaError(400, 'bad_id', '条目 id 坏了')
  }
}

function listOptions(query: Record<string, string | undefined>): ListOptions {
  const limit = query.limit ? Math.min(Number(query.limit) || 100, 500) : 100
  const kinds = (query.kinds ?? '')
    .split(',')
    .filter(isMediaKind)
    .slice(0, 8) as MediaKind[]
  const sortBy = SORTS.includes(query.sortBy as SortBy) ? (query.sortBy as SortBy) : undefined
  const sortOrder = query.sortOrder === 'asc' || query.sortOrder === 'desc' ? (query.sortOrder as SortOrder) : undefined
  return {
    parentId: query.parentId ?? undefined,
    kinds: kinds.length ? kinds : undefined,
    sortBy,
    sortOrder,
    cursor: query.cursor,
    limit,
    recursive: query.recursive === '1',
  }
}

function stringField(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function requireWrite(adapter: MediaSourceAdapter): void {
  if (!adapter.capabilities.write) throw new MediaError(403, 'read_only', '这个来源只能看')
}

export function registerApiRoutes(
  app: FastifyInstance,
  deps: { config: Config; signer: Signer; adapterFor: AdapterFor; tickets: TicketService },
): void {
  const { config, signer, adapterFor, tickets } = deps

  /** User tokens must not ride in media URLs; a ticket stands in for them. */
  function ticketFor(req: FastifyRequest, adapter: MediaSourceAdapter): string | null {
    if (adapter.type !== 'lulu-files' || !req.identity || !config.lulu || config.lulu.tokenMode === 'service') return null
    return tickets.issue(req.identity, adapter.id, ticketTtl(req.identityExpiresAt))
  }

  app.get('/api/health', async () => ({ ok: true }))

  app.get('/api/config', async (req) => {
    const sources = []
    for (const id of ['local', 'lulu'] as const) {
      if (id === 'local' && !config.mediaRoot) continue
      if (id === 'lulu' && !config.lulu) continue
      const adapter = adapterFor(req, id)
      const health = await Promise.race([
        adapter.healthCheck(),
        new Promise<{ ok: boolean; message: string }>((resolve) =>
          setTimeout(() => resolve({ ok: false, message: '检查超时' }), 3000),
        ),
      ])
      sources.push({
        id: adapter.id,
        label: adapter.label,
        type: adapter.type,
        capabilities: adapter.capabilities,
        health,
      })
    }
    return { authMode: config.authMode, maxUploadMb: config.maxUploadMb, sources }
  })

  app.get<{ Params: SourceParams; Querystring: Record<string, string> }>(
    '/api/sources/:sid/items',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      const ticket = ticketFor(req, adapter)
      const page = await adapter.list(listOptions(req.query))
      return { ...page, items: await decoratePage(adapter, page.items, signer, ticket) }
    },
  )

  app.get<{ Params: ItemParams }>('/api/sources/:sid/items/:id64', async (req) => {
    const adapter = adapterFor(req, req.params.sid)
    return decorateItem(adapter, await adapter.getItem(decodeId(req.params.id64)), signer, ticketFor(req, adapter))
  })

  app.get<{ Params: ItemParams }>('/api/sources/:sid/items/:id64/text', async (req) => {
    const adapter = adapterFor(req, req.params.sid)
    const item = await adapter.getItem(decodeId(req.params.id64))
    const opened = await adapter.openStream(item.id)
    const chunks: Buffer[] = []
    let size = 0
    let truncated = false
    const stream = opened.stream as NodeJS.ReadableStream & { destroy(): void }
    try {
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk as Buffer))
        size += chunks.at(-1)!.length
        if (size >= PREVIEW_LIMIT) {
          truncated = true
          break
        }
      }
    } catch (err) {
      throw new MediaError(502, 'preview_failed', `读不出来：${(err as Error).message}`)
    } finally {
      stream.destroy()
    }
    const text = Buffer.concat(chunks).subarray(0, PREVIEW_LIMIT).toString('utf8')
    return { text, truncated, mime: opened.mime, name: item.name }
  })

  app.get<{ Params: SourceParams; Querystring: Record<string, string> }>(
    '/api/sources/:sid/search',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      const ticket = ticketFor(req, adapter)
      const query = (req.query.q ?? '').trim()
      if (!adapter.search) throw new MediaError(400, 'no_search', '这个来源不支持搜索')
      if (!query) return { items: [] }
      const page = await adapter.search(query, { limit: 100 })
      return { ...page, items: await decoratePage(adapter, page.items, signer, ticket) }
    },
  )

  app.post<{ Params: SourceParams; Querystring: { parentId?: string } }>(
    '/api/sources/:sid/upload',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      requireWrite(adapter)
      if (!adapter.upload) throw new MediaError(400, 'read_only', '这个来源只能看')

      const tmpDir = join(config.dataDir, 'tmp')
      const fields = new Map<string, string>()
      let spooled: string | null = null
      let file: { filename: string; mime: string } | null = null
      try {
        for await (const part of req.parts()) {
          if (part.type === 'file') {
            if (file) {
              part.file.resume()
              continue
            }
            const path = join(tmpDir, `up-${randomBytes(6).toString('hex')}.part`)
            try {
              await pipeline(part.file, createWriteStream(path))
            } catch (err) {
              await rm(path, { force: true })
              if (typeof err === 'object' && err !== null && 'statusCode' in err && err.statusCode === 413) {
                throw new MediaError(413, 'too_large', '文件超过上传上限')
              }
              throw err
            }
            if (part.file.truncated) {
              await rm(path, { force: true })
              throw new MediaError(413, 'too_large', '文件超过上传上限')
            }
            spooled = path
            file = { filename: part.filename, mime: part.mimetype }
          } else if (typeof part.value === 'string') {
            fields.set(part.fieldname, part.value)
          }
        }
        if (!spooled || !file) throw new MediaError(400, 'no_file', '没有收到文件')

        const fromQuery = stringField(req.query.parentId)
        const parentId = fromQuery ?? stringField(fields.get('parentId'))
        const path = spooled
        const item = await adapter.upload(parentId, {
          stream: createReadStream(path),
          filename: file.filename,
          mime: file.mime,
          reopen: () => createReadStream(path),
        })
        return decorateItem(adapter, item, signer, ticketFor(req, adapter))
      } finally {
        if (spooled) await rm(spooled, { force: true })
      }
    },
  )

  app.post<{ Params: SourceParams; Body: { parentId?: unknown; name?: unknown } }>(
    '/api/sources/:sid/folders',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      requireWrite(adapter)
      if (!adapter.mkdir) throw new MediaError(400, 'read_only', '这个来源只能看')
      const name = stringField(req.body?.name)
      if (!name) throw new MediaError(400, 'invalid_name', '名字不能为空')
      const parentId = stringField(req.body?.parentId) ?? null
      return decorateItem(adapter, await adapter.mkdir(parentId, name), signer, ticketFor(req, adapter))
    },
  )

  app.patch<{ Params: ItemParams; Body: { name?: unknown } }>(
    '/api/sources/:sid/items/:id64',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      requireWrite(adapter)
      if (!adapter.rename) throw new MediaError(400, 'read_only', '这个来源只能看')
      const name = stringField(req.body?.name)
      if (!name) throw new MediaError(400, 'invalid_name', '名字不能为空')
      return decorateItem(adapter, await adapter.rename(decodeId(req.params.id64), name), signer, ticketFor(req, adapter))
    },
  )

  app.delete<{ Params: ItemParams }>('/api/sources/:sid/items/:id64', async (req, reply) => {
    const adapter = adapterFor(req, req.params.sid)
    requireWrite(adapter)
    if (!adapter.remove) throw new MediaError(400, 'read_only', '这个来源只能看')
    await adapter.remove(decodeId(req.params.id64))
    return reply.code(204).send()
  })
}
