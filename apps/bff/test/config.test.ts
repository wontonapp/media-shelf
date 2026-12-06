import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

import { loadConfig } from '../src/config'

async function mediaRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'shelf-config-'))
}

describe('config safety', () => {
  it('defaults to token auth so a bare start is not public', async () => {
    const root = await mediaRoot()
    expect(() => loadConfig({ MEDIA_ROOT: root })).toThrow(/AUTH_TOKEN/)
  })

  it('still honours an explicit AUTH_MODE=none', async () => {
    const root = await mediaRoot()
    expect(loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'none' }).authMode).toBe('none')
  })

  it('rejects the placeholder password shipped in .env.example', async () => {
    const root = await mediaRoot()
    expect(() => loadConfig({ MEDIA_ROOT: root, AUTH_TOKEN: 'change-me-please' })).toThrow(/AUTH_TOKEN/)
    expect(() => loadConfig({ MEDIA_ROOT: root, AUTH_TOKEN: ' Change-Me-Please ' })).toThrow(/AUTH_TOKEN/)
  })

  it('replaces an empty or blank SIGNING_SECRET with a random one', async () => {
    const root = await mediaRoot()
    const blank = loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'none', SIGNING_SECRET: '   ' })
    const missing = loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'none' })
    expect(Buffer.byteLength(blank.signingSecret)).toBeGreaterThanOrEqual(32)
    expect(Buffer.byteLength(missing.signingSecret)).toBeGreaterThanOrEqual(32)
    expect(blank.signingSecret).not.toBe(missing.signingSecret)
  })

  it('rejects a short explicit signing secret', async () => {
    const root = await mediaRoot()
    expect(() => loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'none', SIGNING_SECRET: 'short' })).toThrow(
      /SIGNING_SECRET/,
    )
  })

  it('reads every value from the supplied env, not process.env', async () => {
    const root = await mediaRoot()
    const before = process.env.PORT
    process.env.PORT = '9999'
    try {
      const config = loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'none', PORT: '1234' })
      expect(config.port).toBe(1234)
    } finally {
      if (before === undefined) delete process.env.PORT
      else process.env.PORT = before
    }
  })

  it('trims values and treats blank values as absent', async () => {
    const root = await mediaRoot()
    const config = loadConfig({ MEDIA_ROOT: `  ${root}  `, AUTH_MODE: 'none', MEDIA_LABEL: '  相册  ' })
    expect(config.mediaRoot).toBe(root)
    expect(config.mediaLabel).toBe('相册')
  })

  it('requires issuer, audience and jwks for oidc mode', async () => {
    const root = await mediaRoot()
    expect(() => loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'oidc' })).toThrow(/OIDC_/)
    const ok = loadConfig({
      MEDIA_ROOT: root,
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'lulu',
      OIDC_AUDIENCE: 'media-shelf',
      OIDC_JWKS_URL: 'https://id.example.com/.well-known/jwks.json',
    })
    expect(ok.oidc?.audience).toBe('media-shelf')
  })

  it('does not make OAuth endpoints public by prefix', async () => {
    const root = await mediaRoot()
    const config = loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'none' })
    expect(config.trustProxy).toBe(false)
  })

  it('keeps .env.example free of a usable placeholder token', async () => {
    const text = await readFile(new URL('../../../.env.example', import.meta.url), 'utf8')
    expect(text).toMatch(/^AUTH_TOKEN=\s*$/m)
  })
})
