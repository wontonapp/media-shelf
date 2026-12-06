import {
  MediaError,
  isMediaKind,
  type ListOptions,
  type MediaKind,
  type SortBy,
  type SortOrder,
} from '@media-shelf/adapter-core'
import type { FastifyInstance } from 'fastify'

import type { Config } from './config.js'
import { decorateItem, decoratePage } from './decorate.js'
import type { AdapterFor } from './sources.js'
import type { Signer } from './sign.js'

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

export function registerApiRoutes(
  app: FastifyInstance,
  deps: { config: Config; signer: Signer; adapterFor: AdapterFor },
): void {
  const { config, signer, adapterFor } = deps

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
      const page = await adapter.list(listOptions(req.query))
      return { ...page, items: await decoratePage(adapter, page.items, signer) }
    },
  )

  app.get<{ Params: ItemParams }>('/api/sources/:sid/items/:id64', async (req) => {
    const adapter = adapterFor(req, req.params.sid)
    const item = await adapter.getItem(decodeId(req.params.id64))
    return decorateItem(adapter, item, signer)
  })

  app.get<{ Params: ItemParams }>('/api/sources/:sid/items/:id64/text', async (req) => {
    const adapter = adapterFor(req, req.params.sid)
    const item = await adapter.getItem(decodeId(req.params.id64))
    const opened = await adapter.openStream(item.id)
    const chunks: Buffer[] = []
    let size = 0
    let truncated = false
    const stream = opened.stream as NodeJS.ReadableStream & { destroy(): void }
    const done = Promise.withResolvers<void>()
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      size += chunk.length
      if (size >= PREVIEW_LIMIT) {
        truncated = true
        stream.destroy()
        done.resolve()
      }
    })
    stream.on('end', () => done.resolve())
    stream.on('error', (err) => done.reject(err))
    await done.promise.catch(() => {})
    const text = Buffer.concat(chunks).subarray(0, PREVIEW_LIMIT).toString('utf8')
    return { text, truncated, mime: opened.mime, name: item.name }
  })

  app.get<{ Params: SourceParams; Querystring: Record<string, string> }>(
    '/api/sources/:sid/search',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      const query = (req.query.q ?? '').trim()
      if (!adapter.search) throw new MediaError(400, 'no_search', '这个来源不支持搜索')
      if (!query) return { items: [] }
      const page = await adapter.search(query, { limit: 100 })
      return { ...page, items: await decoratePage(adapter, page.items, signer) }
    },
  )

  app.post<{ Params: SourceParams }>('/api/sources/:sid/upload', async (req) => {
    const adapter = adapterFor(req, req.params.sid)
    if (!adapter.upload) throw new MediaError(400, 'read_only', '这个来源只能看')
    const part = await req.file({ limits: { fileSize: config.maxUploadMb * 1024 * 1024 } })
    if (!part) throw new MediaError(400, 'no_file', '没有收到文件')
    const parentField = part.fields.parentId
    const parentId =
      parentField && !Array.isArray(parentField) && 'value' in parentField && typeof parentField.value === 'string'
        ? parentField.value
        : null
    const item = await adapter.upload(parentId, {
      stream: part.file,
      filename: part.filename,
      mime: part.mimetype,
    })
    return decorateItem(adapter, item, signer)
  })

  app.post<{ Params: SourceParams; Body: { parentId?: string | null; name?: string } }>(
    '/api/sources/:sid/folders',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      if (!adapter.mkdir) throw new MediaError(400, 'read_only', '这个来源只能看')
      const name = req.body?.name?.trim()
      if (!name) throw new MediaError(400, 'invalid_name', '名字不能为空')
      return decorateItem(adapter, await adapter.mkdir(req.body.parentId ?? null, name), signer)
    },
  )

  app.patch<{ Params: ItemParams; Body: { name?: string } }>(
    '/api/sources/:sid/items/:id64',
    async (req) => {
      const adapter = adapterFor(req, req.params.sid)
      if (!adapter.rename) throw new MediaError(400, 'read_only', '这个来源只能看')
      const name = req.body?.name?.trim()
      if (!name) throw new MediaError(400, 'invalid_name', '名字不能为空')
      return decorateItem(adapter, await adapter.rename(decodeId(req.params.id64), name), signer)
    },
  )

  app.delete<{ Params: ItemParams }>('/api/sources/:sid/items/:id64', async (req, reply) => {
    const adapter = adapterFor(req, req.params.sid)
    if (!adapter.remove) throw new MediaError(400, 'read_only', '这个来源只能看')
    await adapter.remove(decodeId(req.params.id64))
    return reply.code(204).send()
  })

}
