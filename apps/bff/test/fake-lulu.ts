import { createHash, generateKeyPairSync, randomUUID, sign as edSign, verify as edVerify, type KeyObject } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { MediaItem, MediaUrls } from '@media-shelf/adapter-core'

import { LuluFilesAdapter, type LuluTokenProvider } from '../src/adapters/lulu-files'
import type { ContractCase, ContractSeed } from '@media-shelf/adapter-core/contract'

/** 8×8 grey PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR42mNkYPhfz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC',
  'base64',
)

const SERVICE_TOKEN = 'service-token'
const IDENTITY = 'identity-token'
const AUDIENCE = 'media-shelf'

interface Node {
  id: string
  parentId: string | null
  path: string
  name: string
  kind: MediaItem['kind']
  mime: string
  bytes: number
  data: Buffer
  updatedAt: number
}

export interface FakeRequest {
  method: string
  path: string
  auth: string | undefined
  contentLength: string | undefined
  contentType: string | undefined
}

export interface FakeLulu {
  url: string
  close(): Promise<void>
  nodes: Map<string, Node>
  requests: FakeRequest[]
  issueAppToken(audience: string, over?: Record<string, unknown>): string
  mintWith(privateKey: KeyObject, payload: Record<string, unknown>, alg?: string): string
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
  })
}

export const testUrls: MediaUrls = {
  stream: (sid, id) => `/m/stream/${sid}/${encodeURIComponent(id)}`,
  download: (sid, id) => `/m/download/${sid}/${encodeURIComponent(id)}`,
  thumb: (sid, id, size, version) => `/m/thumb-${size}/${sid}/${encodeURIComponent(id)}?v=${version}`,
}

/** In-memory stand-in for lulu's file API; the contract in docs/ pins the shape. */
export async function startFakeLulu(): Promise<FakeLulu> {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const publicJwk = publicKey.export({ format: 'jwk' })
  const nodes = new Map<string, Node>()
  const at = Date.parse('2026-01-02T03:04:05Z')

  function put(parentId: string | null, name: string, kind: Node['kind'], mime: string, data: Buffer): Node {
    const parent = parentId ? nodes.get(parentId) : null
    const path = `${parent?.path ?? ''}/${name}`.replace('//', '/')
    const node: Node = {
      id: randomUUID(),
      parentId,
      path,
      name,
      kind,
      mime,
      bytes: data.length,
      data,
      updatedAt: at,
    }
    nodes.set(node.id, node)
    return node
  }

  const rootFolder = put(null, 'album', 'folder', 'inode/directory', Buffer.alloc(0))
  put(rootFolder.id, 'nested.png', 'image', 'image/png', PNG)
  put(null, 'a-cat.png', 'image', 'image/png', PNG)
  put(null, 'b-dog.png', 'image', 'image/png', PNG)
  const videoData = Buffer.alloc(4096)
  for (let i = 0; i < videoData.length; i++) videoData[i] = i % 251
  put(null, 'c-clip.mp4', 'video', 'video/mp4', videoData)
  put(null, 'd-song.mp3', 'audio', 'audio/mpeg', Buffer.from('ID3fakesongbytes'))
  put(null, 'c-clip.srt', 'document', 'application/x-subrip', Buffer.from('1\n00:00:00,500 --> 00:00:01,500\n嗨\n'))
  put(null, 'e-note.txt', 'document', 'text/plain', Buffer.from('hello note\n'))

  function mintWith(key: KeyObject, claims: Record<string, unknown>, alg = 'EdDSA'): string {
    const header = Buffer.from(JSON.stringify({ alg, typ: 'JWT' })).toString('base64url')
    const payload = Buffer.from(
      JSON.stringify({
        iss: 'lulu',
        aud: AUDIENCE,
        sub: 'user-1',
        exp: Math.floor(Date.now() / 1000) + 900,
        ...claims,
      }),
    ).toString('base64url')
    const sig = alg === 'none' ? '' : edSign(null, Buffer.from(`${header}.${payload}`), key).toString('base64url')
    return `${header}.${payload}.${sig}`
  }

  function issueAppToken(audience: string, over: Record<string, unknown> = {}): string {
    return mintWith(privateKey, { aud: audience, ...over })
  }

  function claimsOf(req: IncomingMessage): { aud?: string; exp?: number } | null {
    const [header, payload, sig] = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').split('.')
    if (!header || !payload || !sig) return null
    const ok = edVerify(null, Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(sig, 'base64url'))
    if (!ok) return null
    return JSON.parse(Buffer.from(payload, 'base64url').toString()) as { aud?: string; exp?: number }
  }

  function authorised(req: IncomingMessage): boolean {
    if ((req.headers.authorization ?? '') === `Bearer ${SERVICE_TOKEN}`) return true
    const claims = claimsOf(req)
    return !!claims && claims.aud === AUDIENCE && (claims.exp ?? 0) > Date.now() / 1000
  }

  function wire(node: Node): Record<string, unknown> {
    const out: Record<string, unknown> = { ...node }
    delete out.data
    if (node.kind === 'video') {
      const sub = [...nodes.values()].find((n) => n.name === 'c-clip.srt')
      out.videoMeta = { subtitles: sub ? [{ label: '简体中文', lang: 'zh', url: sub.id }] : [] }
    }
    return out
  }

  const requests: FakeRequest[] = []
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake')
    const parts = url.pathname.split('/').filter(Boolean)
    requests.push({
      method: req.method ?? '',
      path: url.pathname,
      auth: req.headers.authorization,
      contentLength: req.headers['content-length'],
      contentType: req.headers['content-type'],
    })

    if (url.pathname === '/.well-known/jwks.json') {
      return json(res, 200, { keys: [{ ...publicJwk, kid: 'k1', use: 'sig', alg: 'EdDSA' }] })
    }
    if (url.pathname === '/api/auth/app-token') {
      if ((req.headers.authorization ?? '') !== `Bearer ${IDENTITY}` && !claimsOf(req)) return json(res, 401, { error: 'unauthorized' })
      const body = JSON.parse((await readBody(req)).toString() || '{}') as { audience?: string }
      return json(res, 200, { token: issueAppToken(body.audience ?? AUDIENCE, { jti: randomUUID() }), expiresIn: 900 })
    }
    if (!authorised(req)) return json(res, 401, { error: 'unauthorized' })

    if (parts[0] === 'subtitle-redirect' && parts[1] && parts[2]) {
      res.writeHead(302, { location: `/api/files/${parts[1]}/subtitle/${parts[2]}` })
      return res.end()
    }

    if (url.pathname === '/api/files' && req.method === 'GET') {
      const parentId = url.searchParams.get('parentId')
      const recursive = url.searchParams.get('recursive') === '1'
      const kinds = url.searchParams.get('kinds')?.split(',')
      let items = [...nodes.values()].filter((n) => (recursive ? n.id !== rootFolder.id : n.parentId === parentId))
      if (kinds?.length) items = items.filter((n) => kinds.includes(n.kind))
      const sortBy = url.searchParams.get('sortBy') ?? 'name'
      const direction = url.searchParams.get('sortOrder') === 'desc' ? -1 : 1
      items.sort((a, b) => {
        const va = sortBy === 'bytes' ? a.bytes : sortBy === 'updatedAt' ? a.updatedAt : a.name
        const vb = sortBy === 'bytes' ? b.bytes : sortBy === 'updatedAt' ? b.updatedAt : b.name
        if (va === vb) return a.name.localeCompare(b.name)
        return (va < vb ? -1 : 1) * direction
      })
      const offset = Number(url.searchParams.get('cursor') ?? 0)
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 100), 500)
      const page = items.slice(offset, offset + limit)
      return json(res, 200, {
        items: page.map(wire),
        nextCursor: offset + limit < items.length ? String(offset + limit) : undefined,
      })
    }
    if (url.pathname === '/api/files' && req.method === 'POST') {
      const body = await readBody(req)
      const contentType = req.headers['content-type'] ?? ''
      const boundary = /boundary=(.+)$/.exec(contentType)?.[1]
      if (!boundary) return json(res, 400, { error: 'no_boundary' })
      const form = parseMultipart(body, boundary)
      const file = form.file
      if (!file) return json(res, 400, { error: 'no_file' })
      if ([...nodes.values()].some((n) => n.parentId === (form.parentId ?? null) && n.name === file.filename)) {
        return json(res, 409, { error: 'exists' })
      }
      return json(res, 201, wire(put(form.parentId ?? null, file.filename, 'document', file.mime, file.data)))
    }
    if (url.pathname === '/api/files/mkdir' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString() || '{}') as { parentId?: string | null; name?: string }
      if ([...nodes.values()].some((n) => n.parentId === (body.parentId ?? null) && n.name === body.name)) {
        return json(res, 409, { error: 'exists' })
      }
      return json(res, 201, wire(put(body.parentId ?? null, body.name ?? 'untitled', 'folder', 'inode/directory', Buffer.alloc(0))))
    }
    if (url.pathname === '/api/files/search') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      return json(res, 200, { items: [...nodes.values()].filter((n) => n.name.toLowerCase().includes(q)).map(wire) })
    }
    if (parts[0] === 'api' && parts[1] === 'files' && parts[2]) {
      const node = nodes.get(parts[2])
      if (!node) return json(res, 404, { error: 'not_found' })
      if (parts.length === 3) {
        if (req.method === 'PATCH') {
          const body = JSON.parse((await readBody(req)).toString() || '{}') as { name?: string }
          if (body.name) node.name = body.name
          return json(res, 200, wire(node))
        }
        if (req.method === 'DELETE') {
          nodes.delete(node.id)
          return json(res, 200, { ok: true })
        }
        return json(res, 200, wire(node))
      }
      if (parts[3] === 'thumb') {
        res.writeHead(200, { 'content-type': 'image/png' })
        return res.end(PNG)
      }
      if (parts[3] === 'subtitle' && parts[4]) {
        const sub = nodes.get(parts[4])
        res.writeHead(200, { 'content-type': 'application/x-subrip' })
        return res.end(sub?.data ?? Buffer.from(''))
      }
      if (parts[3] === 'content') {
        const range = req.headers.range
        if (range) {
          const [, startRaw, endRaw] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? []
          let start = Number(startRaw)
          let end = Number(endRaw || node.bytes - 1)
          if (startRaw === '') {
            start = Math.max(0, node.bytes - Number(endRaw))
            end = node.bytes - 1
          }
          if (!Number.isFinite(start) || start >= node.bytes) {
            res.writeHead(416, { 'content-range': `bytes */${node.bytes}` })
            return res.end()
          }
          end = Math.min(end, node.bytes - 1)
          res.writeHead(206, {
            'content-type': node.mime,
            'content-length': end - start + 1,
            'content-range': `bytes ${start}-${end}/${node.bytes}`,
          })
          return res.end(node.data.subarray(start, end + 1))
        }
        res.writeHead(200, { 'content-type': node.mime, 'content-length': node.bytes })
        return res.end(node.data)
      }
    }
    return json(res, 404, { error: 'no_route' })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}`,
    nodes,
    requests,
    issueAppToken,
    mintWith,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

function parseMultipart(body: Buffer, boundary: string): { parentId: string | null; file: { filename: string; mime: string; data: Buffer } | null } {
  const parts = body.toString('latin1').split(`--${boundary}`)
  let parentId: string | null = null
  let file: { filename: string; mime: string; data: Buffer } | null = null
  for (const part of parts) {
    const split = part.indexOf('\r\n\r\n')
    if (split < 0) continue
    const head = part.slice(0, split)
    const name = /name="([^"]+)"/.exec(head)?.[1]
    const filename = /filename="([^"]*)"/.exec(head)?.[1]
    const mime = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1] ?? 'application/octet-stream'
    const data = Buffer.from(part.slice(split + 4).replace(/\r\n$/, ''), 'latin1')
    if (name === 'parentId') parentId = data.toString() || null
    if (name === 'file' && filename !== undefined) file = { filename, mime, data }
  }
  return { parentId, file }
}

export function tokenProvider(token: string): LuluTokenProvider {
  return { getToken: async () => token }
}

export function itemSeed(node: Node, sourceId: string): MediaItem {
  return {
    id: node.id,
    sourceId,
    parentId: node.parentId,
    path: node.path,
    name: node.name,
    kind: node.kind,
    mime: node.mime,
    bytes: node.bytes,
    createdAt: at,
    updatedAt: at,
  }
}

const at = Date.parse('2026-01-02T03:04:05Z')

export async function luluCase(fake: FakeLulu, token = SERVICE_TOKEN): Promise<ContractCase> {
  const find = (name: string): Node => {
    const node = [...fake.nodes.values()].find((n) => n.name === name)
    if (!node) throw new Error(`fake seed missing ${name}`)
    return node
  }
  const adapter = new LuluFilesAdapter({
    id: 'lulu',
    label: '噜噜',
    baseUrl: fake.url,
    urls: testUrls,
    tokens: tokenProvider(token),
  })
  const video = find('c-clip.mp4')
  const seed: ContractSeed = {
    folder: itemSeed(find('album'), 'lulu'),
    nestedImage: itemSeed(find('nested.png'), 'lulu'),
    image: itemSeed(find('a-cat.png'), 'lulu'),
    imageB: itemSeed(find('b-dog.png'), 'lulu'),
    video: itemSeed(video, 'lulu'),
    audio: itemSeed(find('d-song.mp3'), 'lulu'),
    document: itemSeed(find('e-note.txt'), 'lulu'),
    imageBytes: PNG,
    videoBytes: video.data,
  }
  return { adapter, seed, cleanup: async () => {} }
}

export function hash(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}
