import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { loadConfig, type Config } from '../src/config'
import { createSigner } from '../src/sign'
import { build } from '../src/server'

let root: string
let app: Awaited<ReturnType<typeof build>>
let config: Config
let signer: ReturnType<typeof createSigner>

async function setup(over: Record<string, string> = {}): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'shelf-bff-'))
  await writeFile(join(root, 'photo.png'), await sharp({ create: { width: 60, height: 40, channels: 3, background: '#a33' } }).png().toBuffer())
  await writeFile(join(root, 'cat.mp4'), Buffer.alloc(100 * 1024 * 1024, 7))
  await writeFile(join(root, 'cat.srt'), '1\n00:00:00,500 --> 00:00:01,500\n你好\n')
  await writeFile(join(root, 'note.md'), `# 标题\n\n${'正文'.repeat(300_000)}`)
  config = loadConfig({
    MEDIA_ROOT: root,
    DATA_DIR: join(root, '.data'),
    SIGNING_SECRET: 'test-secret-test-secret-test-secret',
    AUTH_MODE: 'none',
    ...over,
  })
  signer = createSigner(config.signingSecret, '')
  app = await build(config)
}

function id64(id: string): string {
  return Buffer.from(id).toString('base64url')
}

beforeAll(async () => {
  await setup()
})

afterAll(async () => {
  await app.close()
})

describe('signed media', () => {
  it('streams with a range and no auth header', async () => {
    const url = signer.sign('stream', 'local', '/cat.mp4')
    const res = await app.inject({ method: 'GET', url, headers: { range: 'bytes=5-9' } })
    expect(res.statusCode).toBe(206)
    expect(res.headers['content-range']).toBe(`bytes 5-9/${100 * 1024 * 1024}`)
    expect(res.rawPayload.length).toBe(5)
  })

  it('serves the first frame of a 100 MB file quickly', async () => {
    const url = signer.sign('stream', 'local', '/cat.mp4')
    const started = performance.now()
    const res = await app.inject({ method: 'GET', url, headers: { range: 'bytes=0-65535' } })
    const elapsed = performance.now() - started
    expect(res.statusCode).toBe(206)
    expect(elapsed).toBeLessThan(500)
  })

  it('marks downloads as attachments', async () => {
    const url = signer.sign('download', 'local', '/note.md')
    const res = await app.inject({ method: 'GET', url })
    expect(res.headers['content-disposition']).toContain('attachment')
  })

  it('answers HEAD without a body', async () => {
    const url = signer.sign('stream', 'local', '/cat.mp4')
    const res = await app.inject({ method: 'HEAD', url })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-length']).toBe(String(100 * 1024 * 1024))
    expect(res.rawPayload.length).toBe(0)
  })

  it('rejects a tampered signature', async () => {
    const url = signer.sign('stream', 'local', '/cat.mp4').replace(/(\/m\/stream\/\d+\/)[^/]+/, '$1wrongsig')
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(403)
  })

  it('rejects an expired signature', async () => {
    const url = signer.sign('stream', 'local', '/cat.mp4', '', -1000)
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(410)
  })

  it('404s a missing file', async () => {
    const url = signer.sign('stream', 'local', '/nope.mp4')
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(404)
  })

  it('416s a range past the end', async () => {
    const url = signer.sign('stream', 'local', '/cat.mp4')
    const res = await app.inject({ method: 'GET', url, headers: { range: 'bytes=999999999-' } })
    expect(res.statusCode).toBe(416)
  })
})

describe('thumbnails', () => {
  it('renders, caches and revalidates', async () => {
    const url = signer.urls.thumb('local', '/photo.png', 'sm', 'v1')
    const first = await app.inject({ method: 'GET', url })
    expect(first.statusCode).toBe(200)
    expect(first.headers['content-type']).toBe('image/jpeg')
    const meta = await sharp(first.rawPayload).metadata()
    expect(meta.width).toBeLessThanOrEqual(240)

    const etag = first.headers.etag as string
    const second = await app.inject({ method: 'GET', url })
    expect(second.statusCode).toBe(200)
    expect(second.headers.etag).toBe(etag)
    const third = await app.inject({ method: 'GET', url, headers: { 'if-none-match': etag } })
    expect(third.statusCode).toBe(304)
  })

  it('404s for a text file', async () => {
    const url = signer.urls.thumb('local', '/note.md', 'sm', 'v1')
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(404)
  })
})

describe('subtitles and preview', () => {
  it('converts srt to vtt behind a signature', async () => {
    const bare = signer.sign('sub', 'local', '/cat.mp4', '/cat.srt')
    const url = `${bare}${bare.includes('?') ? '&' : '?'}r=${encodeURIComponent('/cat.srt')}&n=cat.srt`
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(200)
    expect(res.body.startsWith('WEBVTT')).toBe(true)
    expect(res.body).toContain('00:00:00.500 --> 00:00:01.500')
  })

  it('caps text previews', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/sources/local/items/${id64('/note.md')}/text` })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { text: string; truncated: boolean }
    expect(body.truncated).toBe(true)
    expect(Buffer.byteLength(body.text)).toBeLessThan(600 * 1024)
  })
})

describe('api', () => {
  it('lists and decorates items with signed urls', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/sources/local/items?limit=10' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { items: Array<{ name: string; streamUrl?: string; thumbUrl?: string; id64: string }> }
    const photo = body.items.find((i) => i.name === 'photo.png')!
    expect(photo.thumbUrl).toContain('/m/thumb-md/')
    expect(photo.streamUrl).toContain('/m/stream/')
  })

  it('creates a folder, uploads, renames and deletes', async () => {
    const made = await app.inject({
      method: 'POST',
      url: '/api/sources/local/folders',
      payload: { name: '收件箱' },
    })
    expect(made.statusCode).toBe(200)
    const folder = made.json() as { id64: string }

    const boundary = '----shelf'
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="parentId"\r\n\r\n收件箱\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nhello\r\n`),
      Buffer.from(`--${boundary}--\r\n`),
    ])
    const uploaded = await app.inject({
      method: 'POST',
      url: '/api/sources/local/upload',
      payload,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    })
    expect(uploaded.statusCode).toBe(200)
    const item = uploaded.json() as { id64: string; name: string }

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/sources/local/items/${item.id64}`,
      payload: { name: 'b.txt' },
    })
    expect(renamed.statusCode).toBe(200)
    expect((renamed.json() as { name: string }).name).toBe('b.txt')

    const deleted = await app.inject({ method: 'DELETE', url: `/api/sources/local/items/${folder.id64}` })
    expect(deleted.statusCode).toBe(204)
  })

  it('reports configured sources', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config' })
    const body = res.json() as { sources: Array<{ id: string; capabilities: { write: boolean } }> }
    expect(body.sources[0]!.id).toBe('local')
    expect(body.sources[0]!.capabilities.write).toBe(true)
  })

  it('searches', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/sources/local/search?q=photo' })
    expect((res.json() as { items: unknown[] }).items.length).toBe(1)
  })
})

describe('auth', () => {
  it('401s without a session when AUTH_MODE=token', async () => {
    await setup({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    const res = await app.inject({ method: 'GET', url: '/api/config' })
    expect(res.statusCode).toBe(401)

    const login = await app.inject({ method: 'POST', url: '/login', payload: { token: 'wrong' } })
    expect(login.statusCode).toBe(401)

    const good = await app.inject({ method: 'POST', url: '/login', payload: { token: 'open-sesame', next: '/files/x' } })
    expect(good.statusCode).toBe(302)
    expect(good.headers.location).toBe('/files/x')

    const unsafe = await app.inject({ method: 'POST', url: '/login', payload: { token: 'open-sesame', next: '//evil.test' } })
    expect(unsafe.headers.location).toBe('/photos')

    const form = await app.inject({
      method: 'POST',
      url: '/login',
      payload: 'token=open-sesame',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    })
    expect(form.statusCode).toBe(302)
    const cookie = String(good.headers['set-cookie']).split(';')[0]!
    const ok = await app.inject({ method: 'GET', url: '/api/config', headers: { cookie } })
    expect(ok.statusCode).toBe(200)

    const bearer = await app.inject({ method: 'GET', url: '/api/config', headers: { authorization: 'Bearer open-sesame' } })
    expect(bearer.statusCode).toBe(200)
    await app.close()
    await setup()
  })

  it('keeps signed media reachable without a session', async () => {
    await setup({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    const url = createSigner(config.signingSecret, '').sign('stream', 'local', '/photo.png')
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode).toBe(200)
    await app.close()
  })
})

describe('config', () => {
  it('refuses to start without a source', () => {
    expect(() => loadConfig({ SIGNING_SECRET: 'x'.repeat(32), AUTH_MODE: 'none' })).toThrow(/来源/)
  })
  it('refuses token mode without a token', () => {
    expect(() => loadConfig({ MEDIA_ROOT: root, AUTH_MODE: 'token' })).toThrow(/AUTH_TOKEN/)
  })
  it('refuses service mode without a service token', () => {
    expect(() => loadConfig({ LULU_URL: 'http://127.0.0.1:9', AUTH_MODE: 'none' })).toThrow(/LULU_SERVICE_TOKEN/)
  })
})
