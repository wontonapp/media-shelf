import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'

import { beforeAll, describe, expect, it } from 'vitest'

import type {
  ByteStream,
  MediaError,
  MediaItem,
  MediaSourceAdapter,
} from '../src/index.js'

export interface ContractSeed {
  folder: MediaItem
  nestedImage: MediaItem
  image: MediaItem
  imageB: MediaItem
  video: MediaItem
  audio: MediaItem
  document: MediaItem
  /** Raw bytes of `image`, used to compare streamed output. */
  imageBytes: Buffer
  /** Bytes of `video`, bigger so a Range split is meaningful. */
  videoBytes: Buffer
}

export interface ContractCase {
  adapter: MediaSourceAdapter
  seed: ContractSeed
  cleanup(): Promise<void>
}

async function readAll(stream: ByteStream): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream.stream) chunks.push(Buffer.from(chunk as Buffer))
  return Buffer.concat(chunks)
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

export function byteStream(buffer: Buffer): NodeJS.ReadableStream {
  return Readable.from(buffer)
}

/**
 * Behaviour every source adapter must show. Fixtures seed their own data and
 * hand back the items so the suite can assert on bytes and ordering.
 */
export function runAdapterContract(name: string, setup: () => Promise<ContractCase>): void {
  describe(`${name} adapter contract`, () => {
    let c!: ContractCase

    beforeAll(async () => {
      c = await setup()
    })

    it('reports health', async () => {
      const health = await c.adapter.healthCheck()
      expect(health.ok).toBe(true)
    })

    it('lists the root with cursors and no duplicates', async () => {
      const seen = new Set<string>()
      let cursor: string | undefined
      for (let page = 0; page < 20; page++) {
        const res = await c.adapter.list({ parentId: c.seed.folder.parentId, limit: 2, cursor })
        expect(res.items.length).toBeLessThanOrEqual(2)
        for (const item of res.items) {
          expect(seen.has(item.id)).toBe(false)
          seen.add(item.id)
          expect(item.sourceId).toBe(c.adapter.id)
          expect(item.path.startsWith('/')).toBe(true)
          if (item.kind !== 'folder') expect(item.bytes).toBeGreaterThan(0)
        }
        if (!res.nextCursor) break
        cursor = res.nextCursor
      }
      expect(seen.has(c.seed.folder.id)).toBe(true)
      expect(seen.has(c.seed.image.id)).toBe(true)
      expect(seen.has(c.seed.video.id)).toBe(true)
      expect(seen.has(c.seed.audio.id)).toBe(true)
    })

    it('filters by kind', async () => {
      const res = await c.adapter.list({ kinds: ['image'], limit: 100 })
      expect(res.items.length).toBeGreaterThan(0)
      for (const item of res.items) expect(item.kind).toBe('image')
    })

    it('sorts by name in both directions', async () => {
      const opts = { parentId: c.seed.folder.parentId, sortBy: 'name', limit: 100 } as const
      const asc = await c.adapter.list({ ...opts, sortOrder: 'asc' })
      const desc = await c.adapter.list({ ...opts, sortOrder: 'desc' })
      const names = (r: typeof asc) => r.items.map((i) => i.name)
      expect(names(asc)).not.toEqual([...names(desc)])
      expect([...names(asc)].sort()).toEqual(names(asc))
      expect([...names(desc)].sort().reverse()).toEqual(names(desc))
    })

    it('lists folder contents', async () => {
      const res = await c.adapter.list({ parentId: c.seed.folder.id, limit: 100 })
      expect(res.items.map((i) => i.id)).toContain(c.seed.nestedImage.id)
    })

    it('merges nested items into a recursive timeline', async () => {
      const res = await c.adapter.list({ recursive: true, kinds: ['image'], limit: 100 })
      expect(res.items.map((i) => i.id)).toContain(c.seed.nestedImage.id)
    })

    it('returns items by id', async () => {
      const item = await c.adapter.getItem(c.seed.image.id)
      expect(item.name).toBe(c.seed.image.name)
      expect(item.kind).toBe('image')
      expect(item.path).toBe(c.seed.image.path)
    })

    it('404s an unknown id', async () => {
      await expect(c.adapter.getItem('/definitely/missing.zzz')).rejects.toMatchObject({
        status: 404,
      } satisfies Partial<MediaError>)
    })

    it('rejects ids that climb out of the source', async () => {
      const err = await c.adapter.getItem('/../../etc/passwd').catch((e: unknown) => e)
      expect([400, 404]).toContain((err as MediaError).status)
    })

    it('streams a whole file', async () => {
      const descriptor = await c.adapter.getStream(c.seed.image.id)
      expect(descriptor.url).toBeTruthy()
      expect(descriptor.mime).toBe(c.seed.image.mime)
      const bytes = await readAll(await c.adapter.openStream(c.seed.image.id))
      expect(sha(bytes)).toBe(sha(c.seed.imageBytes))
    })

    it('streams a byte range', async () => {
      const video = c.seed.videoBytes
      const start = 10
      const end = 99
      const out = await c.adapter.openStream(c.seed.video.id, { start, end })
      expect(out.range).toEqual({ start, end })
      expect(out.size).toBe(video.length)
      const bytes = await readAll(out)
      expect(bytes.length).toBe(end - start + 1)
      expect(sha(bytes)).toBe(sha(video.subarray(start, end + 1)))
    })

    it('returns an open-ended range to the end of the file', async () => {
      const out = await c.adapter.openStream(c.seed.video.id, { start: c.seed.videoBytes.length - 7 })
      const bytes = await readAll(out)
      expect(bytes.length).toBe(7)
    })

    it('rejects a range past the end', async () => {
      await expect(
        c.adapter.openStream(c.seed.video.id, { start: c.seed.videoBytes.length + 5 }),
      ).rejects.toMatchObject({ status: 416 } satisfies Partial<MediaError>)
    })

    it('renders a thumbnail for an image', async () => {
      if (c.adapter.capabilities.thumbnails === false || !c.adapter.getThumbnail) return
      const thumb = await c.adapter.getThumbnail(c.seed.image, 'md')
      expect(thumb).toBeTruthy()
      expect(thumb!.bytes.length).toBeGreaterThan(0)
      expect(thumb!.mime.startsWith('image/')).toBe(true)
      expect(thumb!.version).not.toBe('')
    })

    it('searches by name', async () => {
      if (!c.adapter.capabilities.search || !c.adapter.search) return
      const res = await c.adapter.search(c.seed.image.name.slice(0, 5), { limit: 100 })
      expect(res!.items.map((i) => i.id)).toContain(c.seed.image.id)
    })
  })
}

/** Write operations are only exercised for sources that advertise them. */
export function runWriteContract(name: string, setup: () => Promise<ContractCase>): void {
  describe(`${name} adapter writes`, () => {
    let c!: ContractCase

    beforeAll(async () => {
      c = await setup()
    })

    it('creates, renames, uploads into and removes', async () => {
      const parent = c.seed.folder.parentId
      const folder = await c.adapter.mkdir!(parent, 'new folder')
      expect(folder.kind).toBe('folder')
      await expect(c.adapter.mkdir!(parent, 'new folder')).rejects.toMatchObject({ status: 409 })
      await expect(c.adapter.mkdir!(parent, '..')).rejects.toMatchObject({ status: 400 })

      const renamed = await c.adapter.rename!(folder.id, 'renamed folder')
      expect(renamed.name).toBe('renamed folder')

      const uploaded = await c.adapter.upload!(renamed.id, {
        stream: byteStream(Buffer.from('hello shelf')),
        filename: 'note.txt',
        mime: 'text/plain',
      })
      expect(uploaded.kind).toBe('document')
      const readBack = await readAll(await c.adapter.openStream(uploaded.id))
      expect(readBack.toString()).toBe('hello shelf')

      await c.adapter.remove!(uploaded.id)
      await expect(c.adapter.getItem(uploaded.id)).rejects.toMatchObject({ status: 404 })
      await c.adapter.remove!(renamed.id)
      await c.cleanup()
    })
  })
}
