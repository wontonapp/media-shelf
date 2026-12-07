import type { Readable } from 'node:stream'

import { MediaError, type MediaItem, type MediaSourceAdapter, type ThumbSize } from '@media-shelf/adapter-core'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import type { Config } from './config.js'
import type { AdapterFor } from './sources.js'
import type { Signer } from './sign.js'
import { decodeSignedParams } from './sign.js'
import { toVtt } from './subs.js'
import type { ThumbnailService } from './thumbs.js'
import type { TicketService } from './tickets.js'

interface SignedParams {
  purpose: string
  exp: string
  sig: string
  sid: string
  id: string
}

type MediaQuery = { v?: string; n?: string; r?: string; t?: string }
type MediaRequest = FastifyRequest<{ Params: SignedParams; Querystring: MediaQuery }>

const THUMB_PURPOSES: Record<string, ThumbSize> = { 'thumb-sm': 'sm', 'thumb-md': 'md', 'thumb-lg': 'lg' }
/** Types a browser executes or parses as a document. */
const ACTIVE_TYPES = new Set(['image/svg+xml', 'text/html', 'application/xhtml+xml', 'application/xml', 'text/xml'])

function decodeName(query: { n?: string }): string {
  return typeof query.n === 'string' ? query.n : 'file'
}

function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

export function registerMediaRoutes(
  app: FastifyInstance,
  deps: { config: Config; signer: Signer; adapterFor: AdapterFor; thumbs: ThumbnailService; tickets: TicketService },
): void {
  const signedUrl = '/m/:purpose/:exp/:sig/:sid/:id'

  async function load(req: MediaRequest) {
    const decoded = decodeSignedParams(req.params)
    if (!decoded) throw new MediaError(400, 'bad_signature', '链接坏了')
    const verified = deps.signer.verify({
      purpose: decoded.purpose,
      sourceId: decoded.sourceId,
      itemId: decoded.itemId,
      version: req.query.v ?? '',
      exp: decoded.expires,
      sig: req.params.sig,
    })
    if (!verified.ok) {
      throw new MediaError(verified.reason === 'expired' ? 410 : 403, verified.reason, verified.reason === 'expired' ? '链接过期了，刷新一下' : '链接对不上')
    }
    const ticketId = typeof req.query.t === 'string' ? req.query.t : null
    const ticket = ticketId ? deps.tickets.get(ticketId, decoded.sourceId) : null
    if (ticketId && !ticket && decoded.sourceId === 'lulu' && deps.config.lulu && deps.config.lulu.tokenMode !== 'service') {
      throw new MediaError(401, 'ticket_expired', '链接的登录票据过期了，刷新一下')
    }
    const adapter = deps.adapterFor(req, decoded.sourceId, ticket?.identity ?? req.identity)
    const item = await adapter.getItem(decoded.itemId)
    return { adapter, item, purpose: decoded.purpose }
  }

  app.route<{ Params: SignedParams; Querystring: MediaQuery }>({
    method: ['GET', 'HEAD'],
    url: signedUrl,
    handler: async (req, reply) => {
      const { adapter, item, purpose } = await load(req)
      const thumbSize = THUMB_PURPOSES[purpose]
      if (thumbSize) return sendThumb(req, reply, deps, adapter, item, thumbSize)

      if (purpose === 'sub') {
        const ref = req.query.v
        if (!ref || !adapter.getSubtitle) throw new MediaError(404, 'no_subtitle', '没有字幕')
        const raw = await adapter.getSubtitle(item, ref)
        const body = toVtt(raw)
        const name = decodeName(req.query)
        return reply
          .header('content-type', 'text/vtt; charset=utf-8')
          .header('cache-control', 'private, max-age=3600')
          .header('content-security-policy', 'sandbox')
          .header('content-disposition', contentDisposition('inline', name))
          .send(req.method === 'HEAD' ? undefined : body)
      }

      if (item.kind === 'folder') throw new MediaError(400, 'not_a_file', '这是文件夹')
      const mime = item.mime.split(';')[0]!.trim().toLowerCase()
      // Chromium's built-in PDF viewer refuses a sandboxed document.
      const sandbox: Record<string, string> = mime === 'application/pdf' ? {} : { 'content-security-policy': 'sandbox' }
      const head = req.method === 'HEAD'
      const etag = `"${item.bytes.toString(16)}-${Math.round(item.updatedAt).toString(16)}"`
      const rangeHeader = req.headers.range

      let range: { start: number; end: number } | undefined
      try {
        range = rangeHeader ? parseRangeHeader(rangeHeader, item.bytes) : undefined
      } catch (err) {
        if (err instanceof MediaError && err.status === 416) {
          return reply
            .code(416)
            .header('content-range', `bytes */${item.bytes}`)
            .headers(sandbox)
            .send({ error: err.code, message: err.message })
        }
        throw err
      }

      if (req.headers['if-none-match'] === etag && !rangeHeader) {
        return reply
          .code(304)
          .header('etag', etag)
          .header('cache-control', 'private, max-age=300')
          .headers(sandbox)
          .send()
      }

      const headers: Record<string, string | number> = {
        'accept-ranges': 'bytes',
        'cache-control': 'private, max-age=300',
        'content-type': item.mime,
        etag,
        // A hostile file cannot script the shelf origin; active types additionally download.
        ...sandbox,
        'content-disposition': contentDisposition(
          purpose === 'download' || ACTIVE_TYPES.has(mime) ? 'attachment' : 'inline',
          item.name,
        ),
      }

      const opened = await adapter.openStream(item.id, range).catch((err) => {
        if (err instanceof MediaError && err.status === 416) {
          reply.header('content-range', `bytes */${item.bytes}`).headers(sandbox)
        }
        throw err
      })
      if (opened.range) {
        headers['content-range'] = `bytes ${opened.range.start}-${opened.range.end}/${opened.size ?? item.bytes}`
        headers['content-length'] = opened.range.end - opened.range.start + 1
        reply.code(206)
      } else if (opened.size !== null) {
        headers['content-length'] = opened.size
      }
      reply.headers(headers)
      if (head) {
        ;(opened.stream as unknown as Readable).destroy()
        return reply.send()
      }
      return reply.send(opened.stream)
    },
  })
}

async function sendThumb(
  req: FastifyRequest,
  reply: FastifyReply,
  deps: { thumbs: ThumbnailService },
  adapter: MediaSourceAdapter,
  item: MediaItem,
  size: ThumbSize,
): Promise<FastifyReply> {
  const thumb = await deps.thumbs.get(adapter, item, size)
  if (!thumb) throw new MediaError(404, 'no_thumbnail', '这张图没有缩略图')
  if (req.headers['if-none-match'] === thumb.etag) {
    return reply.code(304).header('etag', thumb.etag).send()
  }
  return reply
    .header('content-type', 'image/jpeg')
    .header('cache-control', 'private, max-age=86400')
    .header('etag', thumb.etag)
    .send(req.method === 'HEAD' ? undefined : thumb.bytes)
}

function parseRangeHeader(header: string, size: number): { start: number; end: number } {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) throw new MediaError(400, 'bad_range', 'Range 格式不对')
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') throw new MediaError(400, 'bad_range', 'Range 格式不对')
  if (size === 0) throw new MediaError(416, 'range_not_satisfiable', '文件是空的')
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!suffix) throw new MediaError(416, 'range_not_satisfiable', '范围不合法')
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(rawStart)
  const end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1)
  if (start >= size || end < start) throw new MediaError(416, 'range_not_satisfiable', '超出文件长度')
  return { start, end }
}
