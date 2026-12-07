import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { LuluFilesAdapter } from '../src/adapters/lulu-files'
import { startFakeLulu, testUrls, tokenProvider, type FakeLulu } from './fake-lulu'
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

function build(over: Record<string, string> = {}) {
  return new LuluFilesAdapter({
    id: 'lulu',
    label: '噜噜',
    baseUrl: fake.url,
    urls: testUrls,
    tokens: tokenProvider('service-token'),
    ...over,
  })
}

async function video() {
  const item = [...fake.nodes.values()].find((n) => n.name === 'c-clip.mp4')!
  const sub = [...fake.nodes.values()].find((n) => n.name === 'c-clip.srt')!
  return {
    item: {
      id: item.id,
      sourceId: 'lulu',
      parentId: null,
      path: item.path,
      name: item.name,
      kind: 'video' as const,
      mime: item.mime,
      bytes: item.bytes,
      createdAt: 0,
      updatedAt: 0,
    },
    subId: sub.id,
    subText: sub.data.toString(),
  }
}

describe('lulu subtitles', () => {
  it('fetches a relative subtitle reference with the bearer token', async () => {
    const v = await video()
    const adapter = build()
    expect(await adapter.getSubtitle(v.item, v.subId)).toBe(v.subText)
    expect(fake.requests.at(-1)?.auth).toBe('Bearer service-token')
  })

  it('requires the same-origin url to be listed on the item', async () => {
    const v = await video()
    const adapter = build()
    const url = `${fake.url}/api/files/${v.item.id}/subtitle/${v.subId}`
    await expect(adapter.getSubtitle(v.item, url)).rejects.toMatchObject({ status: 400 })
    v.item.videoMeta = { subtitles: [{ label: '简体中文', lang: 'zh', url }] }
    expect(await adapter.getSubtitle(v.item, url)).toBe(v.subText)
    expect(fake.requests.at(-1)?.auth).toBe('Bearer service-token')
  })

  it('rejects any cross-origin url even when it is listed', async () => {
    const seen: Array<string | undefined> = []
    const other = createServer((req, res) => {
      seen.push(req.headers.authorization)
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('1\n00:00:00,000 --> 00:00:01,000\n外部\n')
    })
    const listening = Promise.withResolvers<void>()
    other.listen(0, '127.0.0.1', listening.resolve)
    await listening.promise
    const { port } = other.address() as AddressInfo
    try {
      const v = await video()
      v.item.videoMeta = { subtitles: [{ label: '外部', lang: 'zh', url: `http://127.0.0.1:${port}/sub.srt` }] }
      const adapter = build()
      await expect(adapter.getSubtitle(v.item, `http://127.0.0.1:${port}/sub.srt`)).rejects.toMatchObject({ status: 400 })
      expect(seen).toEqual([])
    } finally {
      const closed = Promise.withResolvers<void>()
      other.close(closed.resolve)
      await closed.promise
    }
  })

  it('rejects an absolute url that is not listed on the item', async () => {
    const v = await video()
    const adapter = build()
    await expect(adapter.getSubtitle(v.item, 'http://127.0.0.1:9/elsewhere.srt')).rejects.toMatchObject({ status: 400 })
  })

  it('refuses redirects instead of following them', async () => {
    const v = await video()
    const url = `${fake.url}/subtitle-redirect/${v.item.id}/${v.subId}`
    v.item.videoMeta = { subtitles: [{ label: '重定向', lang: 'zh', url }] }
    const adapter = build()
    await expect(adapter.getSubtitle(v.item, url)).rejects.toMatchObject({ status: 502 })
  })
})

describe('lulu upload', () => {
  it('streams the body without buffering it into a blob', async () => {
    const adapter = build()
    const size = 3 * 1024 * 1024
    const chunk = Buffer.alloc(64 * 1024, 5)
    const body = Readable.from(
      (function* () {
        for (let sent = 0; sent < size; sent += chunk.length) yield chunk
      })(),
    )
    const item = await adapter.upload(null, { stream: body, filename: 'big.bin', mime: 'application/octet-stream' })
    const node = fake.nodes.get(item.id)!
    expect(node.bytes).toBe(size)
    const post = fake.requests.find((r) => r.method === 'POST' && r.path === '/api/files')!
    expect(post.contentLength).toBeUndefined()
  })
})

describe('lulu upload retry', () => {
  it('rewinds the body after a 401', async () => {
    let calls = 0
    const rotating = {
      async getToken() {
        calls++
        return calls === 1 ? 'stale' : 'service-token'
      },
      invalidate() {},
    }
    const adapter = new LuluFilesAdapter({ id: 'lulu', label: '噜噜', baseUrl: fake.url, urls: testUrls, tokens: rotating })
    const payload = Buffer.from('retry me')
    const item = await adapter.upload(null, {
      stream: Readable.from(payload),
      filename: 'retry.txt',
      mime: 'text/plain',
      reopen: () => Readable.from(payload),
    })
    expect(fake.nodes.get(item.id)?.data.toString()).toBe('retry me')
    expect(calls).toBe(2)
  })
})

describe('user tickets', () => {
  it('serves media through a server ticket when the adapter uses request tokens', async () => {
    h = await startApp({ LULU_URL: fake.url, LULU_TOKEN_MODE: 'request' })
    const identity = fake.issueAppToken('media-shelf')
    const page = await h.app.inject({
      url: '/api/sources/lulu/items?limit=5',
      headers: { 'x-lulu-token': identity },
    })
    expect(page.statusCode).toBe(200)
    const item = page.json<{ items: Array<{ kind: string; streamUrl?: string }> }>().items.find((i) => i.kind !== 'folder')!
    expect(item.streamUrl).toMatch(/[?&]t=/)
    const media = await h.app.inject({ url: item.streamUrl! })
    expect(media.statusCode).toBe(200)
    expect(fake.requests.at(-1)?.auth).toBe(`Bearer ${identity}`)
  })

  it('keeps exchange mode on the user token instead of the service token', async () => {
    h = await startApp({
      LULU_URL: fake.url,
      LULU_TOKEN_MODE: 'exchange',
      LULU_SERVICE_TOKEN: 'service-token',
    })
    const identity = fake.issueAppToken('media-shelf')
    const page = await h.app.inject({
      url: '/api/sources/lulu/items?limit=5',
      headers: { 'x-lulu-token': identity },
    })
    const item = page.json<{ items: Array<{ kind: string; streamUrl?: string }> }>().items.find((i) => i.kind !== 'folder')!
    const media = await h.app.inject({ url: item.streamUrl! })
    expect(media.statusCode).toBe(200)
    const auth = fake.requests.at(-1)?.auth
    expect(auth).not.toBe('Bearer service-token')
    expect(auth?.startsWith('Bearer ey')).toBe(true)

    const exchanges = fake.requests.filter((r) => r.path === '/api/auth/app-token').length
    const thumbs = await h.app.inject({ url: page.json<{ items: Array<{ thumbUrl?: string }> }>().items.find((i) => i.thumbUrl)!.thumbUrl! })
    expect(thumbs.statusCode).toBe(200)
    expect(fake.requests.filter((r) => r.path === '/api/auth/app-token').length).toBeLessThanOrEqual(exchanges)
  })

  it('401s without a ticket in exchange mode even with a service token configured', async () => {
    h = await startApp({
      LULU_URL: fake.url,
      LULU_TOKEN_MODE: 'exchange',
      LULU_SERVICE_TOKEN: 'service-token',
    })
    const item = [...fake.nodes.values()].find((n) => n.name === 'a-cat.png')!
    const url = h.signer.sign('stream', 'lulu', item.id)
    const media = await h.app.inject({ url })
    expect(media.statusCode).toBe(401)

    const bogus = await h.app.inject({ url: `${url}?t=bogus` })
    expect(bogus.statusCode).toBe(401)
    expect((bogus.json() as { error: string }).error).toBe('ticket_expired')

    const identity = fake.issueAppToken('media-shelf')
    const live = h.app.tickets.issue(identity, 'lulu', 1500)!
    expect((await h.app.inject({ url: `${url}?t=${live}` })).statusCode).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 1600))
    const stale = await h.app.inject({ url: `${url}?t=${live}` })
    expect(stale.statusCode).toBe(401)
    expect((stale.json() as { error: string }).error).toBe('ticket_expired')
  })

  it('keeps exchange caches apart for two users', async () => {
    h = await startApp({ LULU_URL: fake.url, LULU_TOKEN_MODE: 'exchange' })
    const a = fake.issueAppToken('media-shelf', { sub: 'user-a' })
    const b = fake.issueAppToken('media-shelf', { sub: 'user-b' })
    const urlFor = async (identity: string) => {
      const page = await h.app.inject({
        url: '/api/sources/lulu/items?limit=5',
        headers: { 'x-lulu-token': identity },
      })
      expect(page.statusCode).toBe(200)
      return page.json<{ items: Array<{ kind: string; streamUrl?: string }> }>().items.find((i) => i.kind !== 'folder')!
        .streamUrl!
    }
    const urlA = await urlFor(a)
    const urlB = await urlFor(b)
    expect((await h.app.inject({ url: urlA })).statusCode).toBe(200)
    const authA = fake.requests.at(-1)?.auth
    expect((await h.app.inject({ url: urlB })).statusCode).toBe(200)
    const authB = fake.requests.at(-1)?.auth
    expect(authA).not.toBe(authB)
    expect(authA?.startsWith('Bearer ey')).toBe(true)
    expect(authB?.startsWith('Bearer ey')).toBe(true)
    for (const identity of [a, b]) {
      const exchanges = fake.requests.filter((r) => r.path === '/api/auth/app-token' && r.auth === `Bearer ${identity}`)
      expect(exchanges).toHaveLength(1)
    }
  })
})
