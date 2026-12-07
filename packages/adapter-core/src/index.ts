/**
 * Media source contract shared by every adapter, the BFF and the web app.
 *
 * A source is a place files live (a mounted directory today; WebDAV,
 * OpenSubsonic, Jellyfin and Immich later). Each view is only a filter over
 * the same model: photos show images and videos, music shows audio, video
 * shows videos, files shows everything.
 */

export type MediaKind = 'folder' | 'image' | 'video' | 'audio' | 'document' | 'other'

export const MEDIA_KINDS: readonly MediaKind[] = [
  'folder',
  'image',
  'video',
  'audio',
  'document',
  'other',
]

export interface MediaItem {
  /** Stable, unique inside the source. */
  id: string
  sourceId: string
  /** Parent folder id for tree sources, null for the root and flat sources. */
  parentId: string | null
  /** Normalised logical path, e.g. "/camera/2026-12/cat.jpg". */
  path: string
  name: string
  kind: MediaKind
  mime: string
  bytes: number
  /** Epoch ms. */
  createdAt: number
  /** Epoch ms. */
  updatedAt: number
  /** EXIF capture time, epoch ms; the photo timeline prefers it. */
  takenAt?: number
  width?: number
  height?: number
  durationSec?: number
  /** Direct child count, folders only. */
  children?: number
  /** Signed URLs filled by the API layer. */
  thumbUrl?: string | null
  posterUrl?: string | null
  streamUrl?: string
  downloadUrl?: string
  /** base64url of id, for URL paths. */
  id64?: string
  audioMeta?: {
    title?: string
    artist?: string
    album?: string
    trackNo?: number
    coverUrl?: string
  }
  videoMeta?: {
    subtitles?: Array<{ label: string; lang: string; url: string }>
  }
  tags?: string[]
  origin?: 'upload' | 'agent' | 'gen-studio' | 'breeze-voice' | 'external'
}

export interface SourceCapabilities {
  browseTree: boolean
  flatTimeline: boolean
  search: boolean
  rangeStream: boolean
  thumbnails: boolean
  write: boolean
  musicMetadata: boolean
}

export const READONLY_CAPABILITIES: SourceCapabilities = {
  browseTree: true,
  flatTimeline: true,
  search: true,
  rangeStream: true,
  thumbnails: true,
  write: false,
  musicMetadata: false,
}

export type SortBy = 'name' | 'updatedAt' | 'takenAt' | 'bytes'
export type SortOrder = 'asc' | 'desc'

export interface ListOptions {
  /** Folder to list. Defaults to the root. */
  parentId?: string | null
  /** View filter, e.g. ['image', 'video'] for photos. */
  kinds?: MediaKind[]
  sortBy?: SortBy
  sortOrder?: SortOrder
  cursor?: string
  /** Defaults to 100. */
  limit?: number
  /** Walk subfolders of parentId and merge into one timeline. */
  recursive?: boolean
}

export interface PageResult<T> {
  items: T[]
  nextCursor?: string
  total?: number
}

export interface StreamDescriptor {
  url: string
  mime: string
  headers?: Record<string, string>
  expiresAt?: number
}

export interface ByteStream {
  stream: NodeJS.ReadableStream
  /** Total size of the representation, or null when the upstream hides it. */
  size: number | null
  mime: string
  /** Inclusive byte range actually returned, when a range was requested. */
  range?: { start: number; end: number }
}

export interface SubtitleTrack {
  label: string
  lang: string
  name: string
  id: string
}

export interface Thumbnail {
  bytes: Buffer
  mime: string
  /** Content-derived version, used for the cache key and ETag. */
  version: string
}

export type ThumbSize = 'sm' | 'md' | 'lg'

export interface MediaSourceAdapter {
  readonly id: string
  readonly type: 'lulu-files' | 'webdav' | 'opensubsonic' | 'jellyfin' | 'immich' | 'local-fs'
  readonly label: string
  readonly capabilities: SourceCapabilities

  healthCheck(signal?: AbortSignal): Promise<{ ok: boolean; message?: string }>
  list(opts?: ListOptions, signal?: AbortSignal): Promise<PageResult<MediaItem>>
  getItem(id: string, signal?: AbortSignal): Promise<MediaItem>
  /** URL the browser can load; filled by the API layer. */
  getStream(id: string): Promise<StreamDescriptor>
  /** Bytes for the Range proxy. */
  openStream(
    id: string,
    range?: { start: number; end?: number },
    signal?: AbortSignal,
  ): Promise<ByteStream>
  /** Raw thumbnail bytes; BFF's sharp stage resizes and caches them. */
  getThumbnail?(item: MediaItem, size: ThumbSize, signal?: AbortSignal): Promise<Thumbnail | null>
  /** Local file path when the source lives on this machine (avoids spooling). */
  localPath?(id: string): Promise<string | null>
  /** Subtitle tracks discovered next to the item. */
  subtitles?(item: MediaItem, signal?: AbortSignal): Promise<SubtitleTrack[]>
  /** Subtitle track text (srt/vtt); `ref` comes from subtitles(). */
  getSubtitle?(item: MediaItem, ref: string, signal?: AbortSignal): Promise<string>

  search?(
    query: string,
    opts?: Omit<ListOptions, 'parentId' | 'cursor'>,
    signal?: AbortSignal,
  ): Promise<PageResult<MediaItem>>
  upload?(
    parentId: string | null,
    file: {
      stream: NodeJS.ReadableStream
      filename: string
      mime: string
      /** Fresh stream after the first one was consumed, used on a 401 retry. */
      reopen?: () => NodeJS.ReadableStream
    },
    onProgress?: (bytes: number) => void,
    signal?: AbortSignal,
  ): Promise<MediaItem>
  mkdir?(parentId: string | null, name: string): Promise<MediaItem>
  rename?(id: string, newName: string): Promise<MediaItem>
  remove?(id: string): Promise<void>
}

export interface MediaUrls {
  stream(sourceId: string, itemId: string, name: string): string
  download(sourceId: string, itemId: string, name: string): string
  thumb(sourceId: string, itemId: string, size: ThumbSize, version: string): string
}

export class MediaError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message?: string) {
    super(message ?? code)
    this.status = status
    this.code = code
  }
}

export function notFound(what = 'item'): never {
  throw new MediaError(404, 'not_found', `${what} not found`)
}

/**
 * MIME -> kind. Sources report MIME when they can; adapters fall back to the
 * extension. Extension wins only for formats a browser serves as text.
 */
const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  html: 'text/html',
  htm: 'text/html',
  xhtml: 'application/xhtml+xml',
  xml: 'text/xml',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  log: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  srt: 'application/x-subrip',
  vtt: 'text/vtt',
  ass: 'text/x-ass',
  zip: 'application/zip',
}

export function mimeOf(name: string, reported?: string | null): string {
  if (reported && reported !== 'application/octet-stream') return reported
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return EXT_MIME[ext] ?? 'application/octet-stream'
}

export function kindOf(mime: string, name: string): MediaKind {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (
    mime === 'application/pdf' ||
    mime.startsWith('text/') ||
    mime === 'application/json'
  ) {
    return 'document'
  }
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (['pdf', 'md', 'markdown', 'txt', 'log', 'json', 'csv'].includes(ext)) return 'document'
  if (mime === 'application/octet-stream') return 'other'
  return 'other'
}

export function isMediaKind(value: string): value is MediaKind {
  return (MEDIA_KINDS as readonly string[]).includes(value)
}

/** Reject names that would escape their folder or hit the OS path length cap. */
export function assertSafeName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new MediaError(400, 'invalid_name', '名字不能为空')
  }
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    throw new MediaError(400, 'invalid_name', '名字里不能有斜杠')
  }
  if (Buffer.byteLength(trimmed) > 240) {
    throw new MediaError(400, 'invalid_name', '名字太长')
  }
  return trimmed
}

/** Parse "bytes=start-end" against a known size. Returns null when unsatisfiable. */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return null
  if (size <= 0) return null
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (suffix === 0) return null
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(rawStart)
  if (start >= size) return null
  const end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1)
  if (end < start) return null
  return { start, end }
}

export function parentOf(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx <= 0 ? '/' : path.slice(0, idx)
}

export function joinPath(parent: string, name: string): string {
  return parent === '/' ? `/${name}` : `${parent}/${name}`
}
