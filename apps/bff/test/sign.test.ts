import { describe, expect, it } from 'vitest'

import { createSigner, decodeSignedParams } from '../src/sign'

const secret = 'x'.repeat(40)

describe('signer', () => {
  it('round-trips a signature', () => {
    const signer = createSigner(secret, '')
    const url = signer.sign('stream', 'local', '/电影/片.mp4')
    const parts = decodeSignedParams(parse(url))
    expect(parts?.itemId).toBe('/电影/片.mp4')
    expect(signer.verify({ ...parts!, purpose: parts!.purpose, version: '', exp: parts!.expires, sig: parse(url).sig }).ok).toBe(true)
  })

  it('keeps the public origin and the download name', () => {
    const signer = createSigner(secret, 'https://media.example.com')
    const url = signer.urls.download('local', '/a.txt', '报告 2026.txt')
    expect(url.startsWith('https://media.example.com/m/download/')).toBe(true)
    expect(new URL(url).searchParams.get('n')).toBe('报告 2026.txt')
  })

  it('binds the version parameter', () => {
    const signer = createSigner(secret, '')
    const url = signer.urls.thumb('local', '/a.jpg', 'md', 'v9')
    const parts = parse(url)
    const decoded = decodeSignedParams(parts)!
    const good = signer.verify({ ...decoded, version: 'v9', exp: decoded.expires, sig: parts.sig })
    const bad = signer.verify({ ...decoded, version: 'v10', exp: decoded.expires, sig: parts.sig })
    expect(good.ok).toBe(true)
    expect(bad).toEqual({ ok: false, reason: 'bad-signature' })
  })

  it('keeps pipe characters inside one field', () => {
    const signer = createSigner(secret, '')
    const url = signer.sign('stream', 'a|b', 'c')
    const parts = parse(url)
    const decoded = decodeSignedParams(parts)!
    expect(decoded.sourceId).toBe('a|b')
    expect(signer.verify({ ...decoded, version: '', exp: decoded.expires, sig: parts.sig }).ok).toBe(true)
  })

  it('expires', () => {
    const signer = createSigner(secret, '')
    const url = signer.sign('stream', 'local', '/a.txt', '', -5)
    const parts = parse(url)
    const decoded = decodeSignedParams(parts)!
    expect(signer.verify({ ...decoded, version: '', exp: decoded.expires, sig: parts.sig })).toEqual({
      ok: false,
      reason: 'expired',
    })
  })
})

function parse(url: string) {
  const u = new URL(url, 'http://x')
  const [, , purpose, exp, sig, sid, id] = u.pathname.split('/')
  return {
    purpose: purpose!,
    exp: exp!,
    sig: sig!,
    sid: sid!,
    id: id!,
    v: u.searchParams.get('v') ?? undefined,
  }
}
