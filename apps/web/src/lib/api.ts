import type { MediaItem, PageResult, SourceCapabilities } from '@media-shelf/adapter-core'

/** Token handed over by the lulu shell; empty when the app stands alone. */
let luluTokenSafe = ''
let luluReady: Promise<void> = Promise.resolve()
let unauthorizedHandler: (() => void) | null = null

export function setLuluToken(token: string): void {
  luluTokenSafe = token
}

/** Config must be fetched after the first shell token, or it would 401. */
export function whenLuluReady(): Promise<void> {
  return luluReady
}

export function trackLuluReady(ready: Promise<void>): void {
  luluReady = ready
}

export function setUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export interface SourceInfo {
  id: string
  label: string
  type: string
  capabilities: SourceCapabilities
  health: { ok: boolean; message?: string }
}

export interface AppConfig {
  authMode: 'none' | 'token' | 'oidc'
  maxUploadMb: number
  sources: SourceInfo[]
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (luluTokenSafe) headers.set('x-lulu-token', luluTokenSafe)
  if (init.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  let res: Response
  try {
    res = await fetch(path, { ...init, headers })
  } catch {
    throw new ApiError(0, 'offline', '连不上服务器，检查网络后再试')
  }
  if (res.status === 401) {
    unauthorizedHandler?.()
    throw new ApiError(401, 'unauthorized', '需要重新登录')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
    throw new ApiError(res.status, body.error ?? String(res.status), body.message ?? `请求失败（${res.status}）`)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const id64 = (id: string) => btoa(unescape(encodeURIComponent(id))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const getConfig = () => api<AppConfig>('/api/config')

export function list(
  sourceId: string,
  opts: {
    parentId?: string
    kinds?: string[]
    sortBy?: string
    sortOrder?: 'asc' | 'desc'
    cursor?: string
    limit?: number
    recursive?: boolean
  },
  signal?: AbortSignal,
): Promise<PageResult<MediaItem>> {
  const params = new URLSearchParams()
  if (opts.parentId) params.set('parentId', opts.parentId)
  if (opts.kinds?.length) params.set('kinds', opts.kinds.join(','))
  if (opts.sortBy) params.set('sortBy', opts.sortBy)
  if (opts.sortOrder) params.set('sortOrder', opts.sortOrder)
  if (opts.cursor) params.set('cursor', opts.cursor)
  if (opts.limit) params.set('limit', String(opts.limit))
  if (opts.recursive) params.set('recursive', '1')
  return api<PageResult<MediaItem>>(`/api/sources/${sourceId}/items?${params}`, { signal })
}

export const getItem = (sourceId: string, id: string) =>
  api<MediaItem>(`/api/sources/${sourceId}/items/${id64(id)}`)

/** Item whose id is already base64url-encoded (route params). */
export const getItemEncoded = (sourceId: string, encoded: string) =>
  api<MediaItem>(`/api/sources/${sourceId}/items/${encoded}`)

export const search = (sourceId: string, query: string) =>
  api<{ items: MediaItem[] }>(`/api/sources/${sourceId}/search?q=${encodeURIComponent(query)}`)

export const textPreview = (sourceId: string, id: string) =>
  api<{ text: string; truncated: boolean; mime: string; name: string }>(
    `/api/sources/${sourceId}/items/${id64(id)}/text`,
  )

export async function upload(
  sourceId: string,
  parentId: string | null,
  file: File,
  onProgress?: (part: number) => void,
): Promise<MediaItem> {
  const form = new FormData()
  if (parentId) form.set('parentId', parentId)
  form.set('file', file)
  const xhr = new XMLHttpRequest()
  const done = Promise.withResolvers<MediaItem>()
  const target = parentId ? `?parentId=${encodeURIComponent(parentId)}` : ''
  xhr.open('POST', `/api/sources/${sourceId}/upload${target}`)
  if (luluTokenSafe) xhr.setRequestHeader('x-lulu-token', luluTokenSafe)
  xhr.upload.onprogress = (event) => {
    if (event.lengthComputable) onProgress?.(event.loaded / event.total)
  }
  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) {
      done.resolve(JSON.parse(xhr.responseText) as MediaItem)
      return
    }
    try {
      const body = JSON.parse(xhr.responseText) as { message?: string; error?: string }
      done.reject(new ApiError(xhr.status, body.error ?? 'upload', body.message ?? '上传失败'))
    } catch {
      done.reject(new ApiError(xhr.status, 'upload', `上传失败（${xhr.status}）`))
    }
  }
  xhr.onerror = () => done.reject(new ApiError(0, 'offline', '上传中断，检查网络后再试'))
  xhr.send(form)
  return done.promise
}

export const mkdir = (sourceId: string, parentId: string | null, name: string) =>
  api<MediaItem>(`/api/sources/${sourceId}/folders`, {
    method: 'POST',
    body: JSON.stringify({ parentId, name }),
  })

export const rename = (sourceId: string, id: string, name: string) =>
  api<MediaItem>(`/api/sources/${sourceId}/items/${id64(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  })

export const remove = (sourceId: string, id: string) =>
  api<void>(`/api/sources/${sourceId}/items/${id64(id)}`, { method: 'DELETE' })

export const logout = () => api<{ ok: true }>('/api/logout', { method: 'POST' })
