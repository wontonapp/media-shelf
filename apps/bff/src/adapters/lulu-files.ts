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
    const size = parseSize(res.headers.get('content-range')) ?? Number(res.headers.get('content-length'))
    return {
      stream: res.body ? Readable.fromWeb(res.body as WebReadableStream) : Readable.from([]),
      size: Number.isFinite(size) ? size : null,
      mime: res.headers.get('content-type') ?? 'application/octet-stream',
      range: range?.end === undefined ? undefined : { start: range.start, end: range.end },
    }
  }

  async getThumbnail(item: MediaItem, size: ThumbSize = 'md', signal?: AbortSignal): Promise<Thumbnail | null> {
    if (item.kind !== 'image' && item.kind !== 'video' && item.kind !== 'audio') return null
    const res = await this.request(`/api/files/${encodeURIComponent(item.id)}/thumb?size=${encodeURIComponent(size)}`, { signal })
    const bytes = Buffer.from(await res.arrayBuffer())
    return { bytes, mime: res.headers.get('content-type') ?? 'image/jpeg', version: `${item.updatedAt}-${item.bytes}` }
  }

  async getSubtitle(item: MediaItem, ref: string): Promise<string> {
    const url = /^https?:\/\//.test(ref) ? ref : `${this.base}/api/files/${encodeURIComponent(item.id)}/subtitle/${encodeURIComponent(ref)}`
    const res = await this.requestAbsolute(url)
    return res.text()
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
    file: { stream: NodeJS.ReadableStream; filename: string; mime: string },
    _onProgress?: (bytes: number) => void,
    signal?: AbortSignal,
  ): Promise<MediaItem> {
    const chunks: Buffer[] = []
    for await (const chunk of file.stream) chunks.push(Buffer.from(chunk as Buffer))
    const form = new FormData()
    if (parentId) form.set('parentId', parentId)
    form.set('file', new Blob([Buffer.concat(chunks)], { type: file.mime }), assertSafeName(file.filename))
    const body = await this.request('/api/files', { method: 'POST', body: form, signal })
    return this.toItem((await body.json()) as Record<string, unknown>)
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

  private async request(path: string, init: RequestInit = {}, retried = false): Promise<Response> {
    const token = await this.tokens.getToken()
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${token}`)
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    let res: Response
    try {
      res = await fetch(this.base + path, { ...init, headers, signal })
    } catch (err) {
      throw new MediaError(502, 'lulu_unreachable', `连不上噜噜：${(err as Error).message}`)
    }
    if (res.status === 401 && !retried && this.tokens.invalidate) {
      this.tokens.invalidate()
      return this.request(path, init, true)
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw this.mapError(res.status, text)
    }
    return res
  }

  private async requestAbsolute(url: string): Promise<Response> {
    const token = await this.tokens.getToken()
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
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

