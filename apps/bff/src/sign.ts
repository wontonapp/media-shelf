import { createHmac, timingSafeEqual } from 'node:crypto'

import type { MediaUrls, ThumbSize } from '@media-shelf/adapter-core'

export type SignedPurpose = 'stream' | 'download' | 'sub' | `thumb-${ThumbSize}`

export interface ParsedSigned {
  purpose: SignedPurpose
  sourceId: string
  itemId: string
  expires: number
}

const THUMB_TTL_MS = 5 * 60 * 1000
/** Playback and subtitle links outlive the buffers a long film keeps open. */
const MEDIA_TTL_MS = 6 * 60 * 60 * 1000
const encoder = new TextEncoder()

function b64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url')
}

/** Fields are length-independent once each is base64url-encoded. */
function signingInput(purpose: string, sourceId: string, itemId: string, version: string, exp: number): string {
  return `v2|${b64(purpose)}|${b64(sourceId)}|${b64(itemId)}|${b64(version)}|${exp}`
}

export interface Signer {
  sign(purpose: SignedPurpose, sourceId: string, itemId: string, version?: string, ttlMs?: number): string
  verify(parts: {
    purpose: string
    sourceId: string
    itemId: string
    version: string
    exp: number
    sig: string
  }): { ok: true } | { ok: false; reason: 'expired' | 'bad-signature' }
  urls: MediaUrls
}

/** Single-resource signatures so long-lived tokens never sit in a media URL. */
export function createSigner(secret: string, baseOrigin: string): Signer {
  const mac = (input: string) => createHmac('sha256', secret).update(input).digest('base64url').slice(0, 24)

  function sign(purpose: SignedPurpose, sourceId: string, itemId: string, version = '', ttlMs = MEDIA_TTL_MS): string {
    const exp = Date.now() + ttlMs
    const sig = mac(signingInput(purpose, sourceId, itemId, version, exp))
    const path = `/m/${purpose}/${exp}/${sig}/${b64(sourceId)}/${b64(itemId)}`
    return `${baseOrigin}${path}${version ? `?v=${encodeURIComponent(version)}` : ''}`
  }

  function verify(parts: {
    purpose: string
    sourceId: string
    itemId: string
    version: string
    exp: number
    sig: string
  }): { ok: true } | { ok: false; reason: 'expired' | 'bad-signature' } {
    if (!Number.isFinite(parts.exp) || parts.exp < Date.now()) return { ok: false, reason: 'expired' }
    const expected = mac(signingInput(parts.purpose, parts.sourceId, parts.itemId, parts.version, parts.exp))
    const a = encoder.encode(expected)
    const b = encoder.encode(parts.sig)
    if (a.length !== b.length) return { ok: false, reason: 'bad-signature' }
    return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'bad-signature' }
  }

  const urls: MediaUrls = {
    stream: (sourceId, itemId, name) => withName(sign('stream', sourceId, itemId), name),
    download: (sourceId, itemId, name) => `${withName(sign('download', sourceId, itemId), name)}&dl=1`,
    thumb: (sourceId, itemId, size, version) =>
      withName(sign(`thumb-${size}`, sourceId, itemId, version, THUMB_TTL_MS), `${version}.jpg`),
  }

  return { sign, verify, urls }
}

/** The signed path is opaque; the trailing segment only exists for download names. */
function withName(signedUrl: string, name: string): string {
  const url = new URL(signedUrl, 'http://shelf.local')
  url.searchParams.set('n', name)
  const relative = url.pathname + url.search
  return signedUrl.startsWith('http') ? url.origin + relative : relative
}

export function decodeSignedParams(params: {
  purpose: string
  exp: string
  sig: string
  sid: string
  id: string
  v?: string
}): ParsedSigned | null {
  const exp = Number(params.exp)
  if (!Number.isFinite(exp)) return null
  let sourceId: string
  let itemId: string
  try {
    sourceId = Buffer.from(params.sid, 'base64url').toString('utf8')
    itemId = Buffer.from(params.id, 'base64url').toString('utf8')
  } catch {
    return null
  }
  return { purpose: params.purpose as SignedPurpose, sourceId, itemId, expires: exp }
}
