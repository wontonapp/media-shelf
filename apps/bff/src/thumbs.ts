import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

import { DOMMatrix, ImageData, Path2D, createCanvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import sharp from 'sharp'

import type { MediaItem, MediaSourceAdapter, ThumbSize } from '@media-shelf/adapter-core'

const globals = globalThis as unknown as Record<string, unknown>
globals.DOMMatrix ??= DOMMatrix
globals.ImageData ??= ImageData
globals.Path2D ??= Path2D

const run = promisify(execFile)
const SIZES: Record<ThumbSize, number> = { sm: 240, md: 640, lg: 1280 }
const SPOOL_LIMIT = 512 * 1024 * 1024
const CACHE_LIMIT = 6000
const RENDER_LIMIT = 2
const PDF_WIDTH = 1280

export interface RenderedThumb {
  bytes: Buffer
  etag: string
}

/**
 * Fetches, downsizes and caches thumbnails. Sources with their own thumbnail
 * endpoint win; otherwise video frames, audio covers and PDF first pages are
 * produced locally (pdfjs) or with ffmpeg.
 */
export class ThumbnailService {
  private readonly dir: string
  private readonly tmp: string
  private readonly inflight = new Map<string, Promise<RenderedThumb | null>>()
  private active = 0
  private readonly waiting: Array<() => void> = []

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
    const job = this.slot(() => this.render(adapter, item, size, key)).finally(() => this.inflight.delete(key))
    this.inflight.set(key, job)
    return job
  }

  /** Browsing a folder of films must not spawn one ffmpeg per tile. */
  private async slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.active < RENDER_LIMIT) this.active += 1
    else {
      const { promise, resolve } = Promise.withResolvers<void>()
      this.waiting.push(resolve)
      await promise
    }
    try {
      return await work()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active -= 1
    }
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
   * Returns a path sharp can read. Local files are read in place; remote ones
   * are spooled to disk, which keeps memory flat for large originals.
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
    if (item.kind !== 'video' && item.kind !== 'audio' && item.mime !== 'application/pdf') return null

    const local = await adapter.localPath?.(item.id).catch(() => null)
    const source = local ? { path: local, temp: false } : await this.spool(adapter, item)
    if (!source) return null

    if (item.mime === 'application/pdf') {
      const page = await this.pdfPage(source.path, source.temp).catch(() => null)
      return page
    }
    const out = join(this.tmp, `${randomBytes(6).toString('hex')}.jpg`)
    try {
      const seek = item.kind === 'video' ? String(Math.min(Math.max((item.durationSec ?? 0) * 0.1, 1), 30)) : '0'
      const args =
        item.kind === 'video'
          ? ['-protocol_whitelist', 'file,pipe', '-threads', '2', '-ss', seek, '-i', source.path, '-frames:v', '1', '-vf', 'scale=1280:-2', '-y', out]
          : ['-protocol_whitelist', 'file,pipe', '-threads', '2', '-i', source.path, '-an', '-frames:v', '1', '-y', out]
      await run('ffmpeg', [...args, '-loglevel', 'error'], { timeout: 30_000 })
      return { path: out, temp: true }
    } catch {
      await rm(out, { force: true })
      return null
    } finally {
      if (source.temp) await rm(source.path, { force: true })
    }
  }

  private async pdfPage(source: string, tempSource: boolean): Promise<{ path: string; temp: boolean } | null> {
    const out = join(this.tmp, `${randomBytes(6).toString('hex')}.png`)
    let task: ReturnType<typeof getDocument> | null = null
    try {
      task = getDocument({
        data: new Uint8Array(await readFile(source)),
        useSystemFonts: true,
        disableFontFace: true,
        verbosity: 0,
      })
      const doc = await task.promise
      const page = await doc.getPage(1)
      const natural = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(2, PDF_WIDTH / Math.max(natural.width, natural.height)) })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvas: canvas as never, canvasContext: canvas.getContext('2d') as never, viewport }).promise
      await writeFile(out, await canvas.encode('png'))
      return { path: out, temp: true }
    } catch {
      await rm(out, { force: true })
      return null
    } finally {
      await task?.destroy().catch(() => {})
      if (tempSource) await rm(source, { force: true })
    }
  }

  private async spool(adapter: MediaSourceAdapter, item: MediaItem): Promise<{ path: string; temp: boolean } | null> {
    const opened = await adapter.openStream(item.id).catch(() => null)
    if (!opened) return null
    if (opened.size !== null && opened.size > SPOOL_LIMIT) {
      ;(opened.stream as unknown as { destroy(): void }).destroy()
      return null
    }
    const path = join(this.tmp, `${randomBytes(6).toString('hex')}.media`)
    let written = 0
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        written += chunk.length
        if (written > SPOOL_LIMIT) callback(new Error('spool_limit'))
        else callback(null, chunk)
      },
    })
    try {
      await pipeline(opened.stream, counter, createWriteStream(path), { signal: AbortSignal.timeout(60_000) })
      return { path, temp: true }
    } catch {
      ;(opened.stream as unknown as { destroy(): void }).destroy()
      await rm(path, { force: true })
      return null
    }
  }

  private async prune(): Promise<void> {
    const entries = await readdir(this.dir).catch(() => [])
    if (entries.length <= CACHE_LIMIT) return
    const stats = (
      await Promise.all(
        entries.map(async (name) => {
          try {
            return { name, at: (await stat(join(this.dir, name))).mtimeMs }
          } catch {
            return null
          }
        }),
      )
    ).filter((entry): entry is { name: string; at: number } => entry !== null)
    stats.sort((a, b) => a.at - b.at)
    await Promise.all(stats.slice(0, stats.length - CACHE_LIMIT).map((s) => rm(join(this.dir, s.name), { force: true })))
  }
}
