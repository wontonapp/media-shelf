import { existsSync } from 'node:fs'
import { createHmac, generateKeyPairSync } from 'node:crypto'

import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { WEB_DIST } from '../src/server'
import { startFakeLulu, type FakeLulu } from './fake-lulu'
import { startApp, type Harness } from './harness'

let fake: FakeLulu
let h: Harness

beforeAll(async () => {
  fake = await startFakeLulu()
})

afterAll(async () => {
  await fake.close()
})

afterEach(async () => {
  await h?.close()
})

function start(over: Record<string, string> = {}) {
  return startApp({
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'lulu',
    OIDC_AUDIENCE: 'media-shelf',
    OIDC_JWKS_URL: `${fake.url}/.well-known/jwks.json`,
    LULU_URL: fake.url,
    LULU_TOKEN_MODE: 'request',
    ...over,
  })
}

describe('oidc login', () => {
  it('accepts a signed token from the header', async () => {
    h = await start()
    const token = fake.issueAppToken('media-shelf')
    const res = await h.app.inject({ url: '/api/config', headers: { 'x-lulu-token': token } })
    expect(res.statusCode).toBe(200)
  })

  it('accepts a signed bearer token', async () => {
    h = await start()
    const res = await h.app.inject({
      url: '/api/config',
      headers: { authorization: `Bearer ${fake.issueAppToken('media-shelf')}` },
    })
    expect(res.statusCode).toBe(200)
  })

  it('rejects expired, misaddressed and unsigned tokens', async () => {
    h = await start()
    const expired = fake.issueAppToken('media-shelf', { exp: Math.floor(Date.now() / 1000) - 10 })
    const wrongAud = fake.issueAppToken('other-app')
    const wrongIss = fake.issueAppToken('media-shelf', { iss: 'evil' })
    const unsigned = fake.issueAppToken('media-shelf')
    const [, payload] = unsigned.split('.')
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${payload}.`
    for (const token of [expired, wrongAud, wrongIss, none]) {
      const res = await h.app.inject({ url: '/api/config', headers: { 'x-lulu-token': token } })
      expect(res.statusCode).toBe(401)
    }
  })

  it('rejects a token signed by another key', async () => {
    h = await start()
    const { privateKey } = generateKeyPairSync('ed25519')
    const forged = fake.mintWith(privateKey, {})
    const res = await h.app.inject({ url: '/api/config', headers: { 'x-lulu-token': forged } })
    expect(res.statusCode).toBe(401)
  })

  it('401s API calls without any token but still serves the shell', async () => {
    h = await start()
    expect((await h.app.inject({ url: '/api/config' })).statusCode).toBe(401)
    const shell = (await h.app.inject({ url: '/photos' })).statusCode
    expect(shell).toBe(existsSync(join(WEB_DIST, 'index.html')) ? 200 : 404)
  })

  it('ignores a leftover AUTH_TOKEN and its cookie', async () => {
    h = await start({ AUTH_TOKEN: 'open-sesame' })
    const login = await h.app.inject({ method: 'POST', url: '/login', payload: { token: 'open-sesame' } })
    expect(login.statusCode).toBe(401)
    expect(
      (await h.app.inject({ url: '/api/config', headers: { authorization: 'Bearer open-sesame' } })).statusCode,
    ).toBe(401)

    const now = String(Date.now())
    const signed = createHmac('sha256', h.config.signingSecret).update(`session|${now}`).digest('base64url').slice(0, 32)
    const cookie = `shelf_session=${now}.${signed}`
    expect((await h.app.inject({ url: '/api/config', headers: { cookie } })).statusCode).toBe(401)
    const shell = (await h.app.inject({ url: '/photos', headers: { cookie } })).statusCode
    expect(shell).toBe(existsSync(join(WEB_DIST, 'index.html')) ? 200 : 404)
  })

  it('loads media tags through a ticket, without headers', async () => {
    h = await start()
    const token = fake.issueAppToken('media-shelf')
    const page = await h.app.inject({
      url: '/api/sources/lulu/items?limit=5',
      headers: { 'x-lulu-token': token },
    })
    expect(page.statusCode).toBe(200)
    const item = page.json<{ items: Array<{ kind: string; thumbUrl?: string; streamUrl?: string }> }>().items.find((i) => i.kind !== 'folder')!
    const url = item.thumbUrl ?? item.streamUrl!
    expect(url).toMatch(/[?&]t=/)
    const media = await h.app.inject({ url })
    expect(media.statusCode).toBe(200)
  })
})
