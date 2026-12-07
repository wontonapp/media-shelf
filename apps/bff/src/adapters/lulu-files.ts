import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'

import {
  MediaError,
  READONLY_CAPABILITIES,
  assertSafeName,
  type ByteStream,
  type ListOptions,
  type MediaItem,
  type MediaSourceAdapter,
  type MediaUrls,
  type PageResult,
  type SourceCapabilities,
  type StreamDescriptor,
  type Thumbnail,
  type ThumbSize,
} from '@media-shelf/adapter-core'

export interface LuluTokenProvider {
  getToken(): Promise<string>
  /** Called after a 401 so the next getToken() can mint a fresh one. */
  invalidate?(): void
}

export interface LuluFilesOptions {
  id: string
  label: string
  baseUrl: string
  urls: MediaUrls
  tokens: LuluTokenProvider
  capabilities?: Partial<SourceCapabilities>
}

const TIMEOUT_MS = 20_000
const UPLOAD_TIMEOUT_MS = 10 * 60_000

/**
 * Talks to lulu's file HTTP API, the same surface the lulu web client uses.
 * The contract lives in `docs/lulu-files-api.md`; lulu side ships it later and
 * the fake server in `test/fake-lulu.ts` pins it meanwhile.
 */
export class LuluFilesAdapter implements MediaSourceAdapter {
  readonly type = 'lulu-files' as const
  readonly id: string
  readonly label: string
  readonly capabilities: SourceCapabilities
  private readonly base: string
  private readonly urls: MediaUrls
  private readonly tokens: LuluTokenProvider

  constructor(private readonly opts: LuluFilesOptions) {
    this.capabilities = { ...READONLY_CAPABILITIES, flatTimeline: true, ...opts.capabilities }
    this.id = opts.id
    this.label = opts.label
    this.base = opts.baseUrl.replace(/\/+$/, '')
    this.urls = opts.urls
    this.tokens = opts.tokens
  }

  async healthCheck(): Promise<{ ok: boolean; message?: string }> {
    try {
      await this.request('/api/files?limit=1')
      return { ok: true }
    } catch (err) {
      return { ok: false, message: (err as Error).message }
    }
  }

  async list(opts: ListOptions = {}, signal?: AbortSignal): Promise<PageResult<MediaItem>> {
    const params = new URLSearchParams()
    if (opts.parentId) params.set('parentId', opts.parentId)
    if (opts.recursive) params.set('recursive', '1')
    if (opts.kinds?.length) params.set('kinds', opts.kinds.join(','))
    if (opts.sortBy) params.set('sortBy', opts.sortBy)
    if (opts.sortOrder) params.set('sortOrder', opts.sortOrder)
    if (opts.cursor) params.set('cursor', opts.cursor)
    if (opts.limit) params.set('limit', String(opts.limit))
    const body = await this.request(`/api/files?${params}`, { signal })
    const page = (await body.json()) as { items: unknown[]; nextCursor?: string; total?: number }
    return {
      items: (page.items ?? []).map((raw) => this.toItem(raw as Record<string, unknown>)),
      nextCursor: page.nextCursor,
      total: page.total,
    }
  }

  async getItem(id: string, signal?: AbortSignal): Promise<MediaItem> {
    const body = await this.request(`/api/files/${encodeURIComponent(id)}`, { signal })
    return this.toItem((await body.json()) as Record<string, unknown>)
  }

  async getStream(id: string): Promise<StreamDescriptor> {
    const item = await this.getItem(id)
    return { url: this.urls.stream(this.id, item.id, item.name), mime: item.mime, expiresAt: Date.now() + 300_000 }
  }

  async openStream(id: string, range?: { start: number; end?: number }, signal?: AbortSignal): Promise<ByteStream> {
    const headers: Record<string, string> = {}
    if (range) headers.range = `bytes=${range.start}-${range.end ?? ''}`
    const res = await this.request(`/api/files/${encodeURIComponent(id)}/content`, { headers, signal })
    const contentRange = res.headers.get('content-range')
    const length = res.headers.get('content-length')
    const size = parseSize(contentRange) ?? (res.status === 200 && length !== null ? Number(length) : null)
    const actual = parseRange(contentRange)
    const effective =
      actual ?? (res.status === 206 && range ? { start: range.start, end: range.end ?? (size !== null ? size - 1 : range.start) } : undefined)
    return {
      stream: res.body ? Readable.fromWeb(res.body as WebReadableStream) : Readable.from([]),
      size: size !== null && Number.isFinite(size) ? size : null,
      mime: res.headers.get('content-type') ?? 'application/octet-stream',
      range: effective,
    }
  }

  async getThumbnail(item: MediaItem, size: ThumbSize = 'md', signal?: AbortSignal): Promise<Thumbnail | null> {
    if (item.kind !== 'image' && item.kind !== 'video' && item.kind !== 'audio') return null
    const res = await this.request(`/api/files/${encodeURIComponent(item.id)}/thumb?size=${encodeURIComponent(size)}`, { signal })
    const bytes = Buffer.from(await res.arrayBuffer())
    return { bytes, mime: res.headers.get('content-type') ?? 'image/jpeg', version: `${item.updatedAt}-${item.bytes}` }
  }

  async getSubtitle(item: MediaItem, ref: string): Promise<string> {
    const absolute = /^https?:\/\//i.test(ref)
    if (absolute && (!this.sameOrigin(ref) || !item.videoMeta?.subtitles?.some((track) => track.url === ref))) {
      throw new MediaError(400, 'bad_subtitle', '字幕必须是同源且在条目的字幕列表里')
    }
    const url = absolute ? ref : `${this.base}/api/files/${encodeURIComponent(item.id)}/subtitle/${encodeURIComponent(ref)}`
    const res = await this.requestAbsolute(url)
    return res.text()
  }

  /** Same-origin requests carry the bearer; cross-origin ones are not sent at all. */
  private sameOrigin(url: string): boolean {
    try {
      return new URL(url).origin === new URL(this.base).origin
    } catch {
      return false
    }
  }

  async subtitles(item: MediaItem): Promise<Array<{ label: string; lang: string; name: string; id: string }>> {
    return (item.videoMeta?.subtitles ?? []).map((s) => ({ label: s.label, lang: s.lang, name: s.url, id: s.url }))
  }

  async search(query: string, opts: Omit<ListOptions, 'parentId' | 'cursor'> = {}, signal?: AbortSignal): Promise<PageResult<MediaItem>> {
    const params = new URLSearchParams({ q: query })
    if (opts.limit) params.set('limit', String(opts.limit))
    const body = await this.request(`/api/files/search?${params}`, { signal })
    const page = (await body.json()) as { items: unknown[]; nextCursor?: string }
    return { items: (page.items ?? []).map((raw) => this.toItem(raw as Record<string, unknown>)), nextCursor: page.nextCursor }
  }

  async upload(
    parentId: string | null,
    file: { stream: NodeJS.ReadableStream; filename: string; mime: string; reopen?: () => NodeJS.ReadableStream },
    onProgress?: (bytes: number) => void,
    signal?: AbortSignal,
  ): Promise<MediaItem> {
    const boundary = `----shelf${randomUUID()}`
    const name = assertSafeName(file.filename).replace(/["\\\r\n]/g, '_')
    const prologue = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="parentId"\r\n\r\n${parentId ?? ''}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${file.mime.replace(/[\r\n]/g, ' ').trim()}\r\n\r\n`,
    )
    const epilogue = Buffer.from(`\r\n--${boundary}--\r\n`)
    const body = (incoming: NodeJS.ReadableStream) =>
      Readable.from(
        (async function* () {
          let sent = 0
          yield prologue
          for await (const chunk of incoming) {
            sent += (chunk as Buffer).length
            onProgress?.(sent)
            yield chunk
          }
          yield epilogue
        })(),
      ) as unknown as ReadableStream
    const res = await this.request(
      '/api/files',
      {
        method: 'POST',
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        body: body(file.stream),
        duplex: 'half',
        signal,
      } as RequestInit,
      false,
      file.reopen ? () => body(file.reopen!()) : undefined,
      UPLOAD_TIMEOUT_MS,
    )
    return this.toItem((await res.json()) as Record<string, unknown>)
  }

  async mkdir(parentId: string | null, name: string): Promise<MediaItem> {
    const body = await this.request('/api/files/mkdir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parentId, name: assertSafeName(name) }),
    })
    return this.toItem((await body.json()) as Record<string, unknown>)
  }

  async rename(id: string, newName: string): Promise<MediaItem> {
    const body = await this.request(`/api/files/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: assertSafeName(newName) }),
    })
    return this.toItem((await body.json()) as Record<string, unknown>)
  }

  async remove(id: string): Promise<void> {
    await this.request(`/api/files/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  private async request(
    path: string,
    init: RequestInit = {},
    retried = false,
    rebuild?: () => RequestInit['body'],
    timeoutMs = TIMEOUT_MS,
  ): Promise<Response> {
    const token = await this.tokens.getToken()
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${token}`)
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    let res: Response
    try {
      res = await fetch(this.base + path, { ...init, headers, signal })
    } catch (err) {
      throw new MediaError(502, 'lulu_unreachable', `连不上噜噜：${(err as Error).message}`)
    }
    if (res.status === 401 && !retried && this.tokens.invalidate && (rebuild || init.body === undefined || typeof init.body === 'string' || init.body instanceof FormData)) {
      this.tokens.invalidate()
      return this.request(path, rebuild ? { ...init, body: rebuild() } : init, true, rebuild, timeoutMs)
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw this.mapError(res.status, text)
    }
    return res
  }

  private async requestAbsolute(url: string): Promise<Response> {
    const headers: Record<string, string> = {}
    if (this.sameOrigin(url)) headers.authorization = `Bearer ${await this.tokens.getToken()}`
    let res: Response
    try {
      res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch (err) {
      throw new MediaError(502, 'lulu_unreachable', `拿不到字幕：${(err as Error).message}`)
    }
    if (!res.ok) throw this.mapError(res.status, await res.text().catch(() => ''))
    return res
  }

  private mapError(status: number, text: string): MediaError {
    let message = text
    try {
      const parsed = JSON.parse(text) as { message?: string; error?: string }
      message = parsed.message ?? parsed.error ?? text
    } catch {
      /* plain text body */
    }
    if (status === 404) return new MediaError(404, 'not_found', message || '文件不见了')
    if (status === 416) return new MediaError(416, 'range_not_satisfiable', message || '超出文件长度')
    if (status === 409) return new MediaError(409, 'exists', message || '同名文件已存在')
    if (status === 401 || status === 403) return new MediaError(401, 'lulu_unauthorized', '噜噜的授权失效了')
    if (status === 400 || status === 422) return new MediaError(400, 'lulu_bad_request', message || '噜噜不认这个请求')
    return new MediaError(502, 'lulu_error', message || `噜噜出错（${status}）`)
  }

  private toItem(raw: Record<string, unknown>): MediaItem {
    const id = String(raw.id ?? '')
    if (!id) throw new MediaError(502, 'lulu_bad_item', '噜噜返回的条目没有 id')
    const name = String(raw.name ?? id.split('/').at(-1) ?? id)
    const item: MediaItem = {
      id,
      sourceId: this.id,
      parentId: (raw.parentId as string | null | undefined) ?? null,
      path: String(raw.path ?? `/${name}`),
      name,
      kind: (raw.kind as MediaItem['kind']) ?? 'other',
      mime: String(raw.mime ?? 'application/octet-stream'),
      bytes: Number(raw.bytes ?? 0),
      createdAt: Number(raw.createdAt ?? raw.updatedAt ?? Date.now()),
      updatedAt: Number(raw.updatedAt ?? Date.now()),
    }
    if (raw.takenAt !== undefined) item.takenAt = Number(raw.takenAt)
    if (raw.width !== undefined) item.width = Number(raw.width)
    if (raw.height !== undefined) item.height = Number(raw.height)
    if (raw.durationSec !== undefined) item.durationSec = Number(raw.durationSec)
    if (raw.children !== undefined) item.children = Number(raw.children)
    if (raw.audioMeta) item.audioMeta = raw.audioMeta as MediaItem['audioMeta']
    if (raw.videoMeta) item.videoMeta = raw.videoMeta as MediaItem['videoMeta']
    if (raw.origin) item.origin = raw.origin as MediaItem['origin']
    if (item.kind !== 'folder') {
      item.thumbUrl = this.urls.thumb(this.id, item.id, 'md', `${item.updatedAt}-${item.bytes}`)
      if (item.kind === 'video' || item.kind === 'audio') {
        item.posterUrl = this.urls.thumb(this.id, item.id, 'lg', `${item.updatedAt}-${item.bytes}`)
      }
    }
    return item
  }
}

function parseSize(contentRange: string | null): number | null {
  const match = contentRange ? /\/(\d+)$/.exec(contentRange) : null
  return match ? Number(match[1]) : null
}

function parseRange(contentRange: string | null): { start: number; end: number } | null {
  const match = contentRange ? /^bytes (\d+)-(\d+)\//.exec(contentRange) : null
  return match ? { start: Number(match[1]), end: Number(match[2]) } : null
}

