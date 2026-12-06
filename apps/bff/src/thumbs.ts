import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

import sharp from 'sharp'

import type { MediaItem, MediaSourceAdapter, ThumbSize } from '@media-shelf/adapter-core'

const run = promisify(execFile)
const SIZES: Record<ThumbSize, number> = { sm: 240, md: 640, lg: 1280 }
const SPOOL_LIMIT = 512 * 1024 * 1024
const CACHE_LIMIT = 6000

export interface RenderedThumb {
  bytes: Buffer
  etag: string
}

/**
 * Fetches, downsizes and caches thumbnails. Sources with their own thumbnail
 * endpoint win; otherwise video frames, audio covers and PDF first pages are
 * produced with ffmpeg / pdftoppm.
 */
export class ThumbnailService {
  private readonly dir: string
  private readonly tmp: string
  private readonly inflight = new Map<string, Promise<RenderedThumb | null>>()

  constructor(dataDir: string, private readonly maxSourceMb: number) {
    this.dir = join(dataDir, 'thumbs')
    this.tmp = join(dataDir, 'tmp')
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    await mkdir(this.tmp, { recursive: true })
  }

  async get(adapter: MediaSourceAdapter, item: MediaItem, size: ThumbSize): Promise<RenderedThumb | null> {
    const key = createHash('sha256')
      .update(`${item.sourceId}|${item.id}|${size}|${item.updatedAt}|${item.bytes}`)
      .digest('hex')
    const cached = await this.readCached(key)
    if (cached) return cached
    const pending = this.inflight.get(key)
    if (pending) return pending
    const job = this.render(adapter, item, size, key).finally(() => this.inflight.delete(key))
    this.inflight.set(key, job)
    return job
  }

  private async readCached(key: string): Promise<RenderedThumb | null> {
    try {
      const bytes = await readFile(join(this.dir, `${key}.jpg`))
      return { bytes, etag: `"${key.slice(0, 24)}"` }
    } catch {
      return null
    }
  }

  private async render(
    adapter: MediaSourceAdapter,
    item: MediaItem,
    size: ThumbSize,
    key: string,
  ): Promise<RenderedThumb | null> {
    const input = await this.inputFor(adapter, item)
    if (!input) return null
    const out = join(this.tmp, `${randomBytes(6).toString('hex')}.jpg`)
    try {
      await sharp(input.path)
        .rotate()
        .resize({ width: SIZES[size], height: SIZES[size], fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 78, progressive: true })
        .toFile(out)
      await rename(out, join(this.dir, `${key}.jpg`))
      const bytes = await readFile(join(this.dir, `${key}.jpg`))
      await this.prune()
      return { bytes, etag: `"${key.slice(0, 24)}"` }
    } catch {
      await rm(out, { force: true })
      return null
    } finally {
      if (input.temp) await rm(input.path, { force: true })
    }
  }

  /**
   * Returns a path sharp can read: source thumbnails are spooled to disk too,
   * which keeps memory flat for large originals.
   */
  private async inputFor(
    adapter: MediaSourceAdapter,
    item: MediaItem,
  ): Promise<{ path: string; temp: boolean } | null> {
    if (item.bytes > this.maxSourceMb * 1024 * 1024) return null
    const own = await adapter.getThumbnail?.(item, 'lg').catch(() => null)
    if (own) {
      const path = join(this.tmp, `${randomBytes(6).toString('hex')}.src`)
      await writeFile(path, own.bytes)
      return { path, temp: true }
    }
    if (item.kind !== 'video' && item.kind !== 'audio') {
      if (item.mime === 'application/pdf') return this.pdfPage(adapter, item)
      return null
    }
    const spool = await this.spool(adapter, item)
    if (!spool) return null
    const out = join(this.tmp, `${randomBytes(6).toString('hex')}.jpg`)
    const seek = item.kind === 'video' ? String(Math.min(Math.max((item.durationSec ?? 0) * 0.1, 1), 30)) : '0'
    const args =
      item.kind === 'video'
        ? ['-ss', seek, '-i', spool.path, '-frames:v', '1', '-vf', 'scale=1280:-2', '-y', out]
        : ['-i', spool.path, '-an', '-frames:v', '1', '-y', out]
    await run('ffmpeg', [...args, '-loglevel', 'error'], { timeout: 30_000 }).catch(() => null)
    await rm(spool.path, { force: true })
    return { path: out, temp: true }
  }

  private async pdfPage(
    adapter: MediaSourceAdapter,
    item: MediaItem,
  ): Promise<{ path: string; temp: boolean } | null> {
    const spool = await this.spool(adapter, item)
    if (!spool) return null
    const stem = spool.path + '.page'
    await run('pdftoppm', ['-f', '1', '-l', '1', '-scale-to', '1280', '-jpeg', '-singlefile', spool.path, stem], {
      timeout: 30_000,
    }).catch(() => null)
    await rm(spool.path, { force: true })
    const page = `${stem}.jpg`
    await stat(page)
    return { path: page, temp: true }
  }

  private async spool(adapter: MediaSourceAdapter, item: MediaItem): Promise<{ path: string } | null> {
    const opened = await adapter.openStream(item.id).catch(() => null)
    if (!opened || (opened.size ?? 0) > SPOOL_LIMIT) return null
    const path = join(this.tmp, `${randomBytes(6).toString('hex')}.media`)
    try {
      await pipeline(opened.stream, createWriteStream(path), { signal: AbortSignal.timeout(60_000) })
      return { path }
    } catch {
      await rm(path, { force: true })
      return null
    }
  }

  private async prune(): Promise<void> {
    const entries = await readdir(this.dir).catch(() => [])
    if (entries.length <= CACHE_LIMIT) return
    const stats = await Promise.all(
      entries.map(async (name) => ({ name, at: (await stat(join(this.dir, name))).mtimeMs })),
    )
    stats.sort((a, b) => a.at - b.at)
    await Promise.all(stats.slice(0, entries.length - CACHE_LIMIT).map((s) => rm(join(this.dir, s.name), { force: true })))
  }
}
