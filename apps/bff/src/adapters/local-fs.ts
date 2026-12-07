import { execFile } from 'node:child_process'
import { constants, createReadStream } from 'node:fs'
import { copyFile, link, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat, unlink } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'

import exifr from 'exifr'
import { parseFile } from 'music-metadata'
import sharp from 'sharp'

import {
  MediaError,
  READONLY_CAPABILITIES,
  assertSafeName,
  joinPath,
  kindOf,
  mimeOf,
  type ByteStream,
  type ListOptions,
  type MediaItem,
  type MediaSourceAdapter,
  type MediaUrls,
  type PageResult,
  type SourceCapabilities,
  type StreamDescriptor,
  type Thumbnail,
  type ThumbSize,
} from '@media-shelf/adapter-core'

const SUB_EXT: Record<string, true> = { '.srt': true, '.vtt': true }
const LANG_LABEL: Record<string, string> = { zh: '简体中文', 'zh-cn': '简体中文', 'zh-tw': '繁體中文', en: 'English', ja: '日本語', ko: '한국어' }
const IMAGE_LIMIT = 40 * 1024 * 1024
const MAX_WALK = 20_000

export interface LocalFsOptions {
  id: string
  label: string
  root: string
  urls: MediaUrls
  capabilities?: Partial<SourceCapabilities>
}

interface CacheEntry {
  takenAt?: number
  width?: number
  height?: number
  durationSec?: number
  audioMeta?: MediaItem['audioMeta']
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const index = next++
      out[index] = await fn(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

async function probeDuration(file: string): Promise<number | undefined> {
  const { promise, resolve } = Promise.withResolvers<number | undefined>()
  execFile(
    'ffprobe',
    ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-threads', '2', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file],
    { timeout: 10_000 },
    (err, stdout) => {
      const value = Number(stdout.trim())
      resolve(err || !Number.isFinite(value) ? undefined : Math.round(value * 10) / 10)
    },
  )
  return promise
}

function ioCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : undefined
}

export class LocalFsAdapter implements MediaSourceAdapter {
  readonly type = 'local-fs' as const
  readonly id: string
  readonly label: string
  readonly capabilities: SourceCapabilities
  private readonly root: string
  private rootRealCache: string | null = null
  private readonly urls: MediaUrls
  private readonly cache = new Map<string, CacheEntry>()

  constructor(private readonly opts: LocalFsOptions) {
    this.capabilities = { ...READONLY_CAPABILITIES, ...opts.capabilities }
    this.id = opts.id
    this.label = opts.label
    this.root = resolve(opts.root)
    this.urls = opts.urls
  }

  async healthCheck(): Promise<{ ok: boolean; message?: string }> {
    try {
      const root = await this.rootReal()
      const s = await stat(root)
      if (!s.isDirectory()) return { ok: false, message: '挂载的不是目录' }
      await readdir(root)
      return { ok: true }
    } catch (err) {
      return { ok: false, message: (err as Error).message }
    }
  }

  async list(opts: ListOptions = {}): Promise<PageResult<MediaItem>> {
    const root = await this.rootReal()
    const parentId = this.normaliseId(opts.parentId ?? '/')
    const parentAbs = parentId === '/' ? root : await this.resolve(parentId)
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500)

    const files = opts.recursive
      ? await this.entriesOf(await this.walk(parentAbs, MAX_WALK))
      : await this.directEntries(parentAbs, parentId)

    const kinds = opts.kinds?.length ? new Set(opts.kinds) : null
    const items = await mapLimit(files, 8, (entry) => this.toItem(entry.abs, entry.rel).catch(() => null))
    const filtered = items
      .filter((i): i is MediaItem => i !== null)
      .filter((i) => !kinds || kinds.has(i.kind))

    const sortBy = opts.sortBy ?? (opts.recursive ? 'takenAt' : 'name')
    const dir = (opts.sortOrder ?? (opts.recursive ? 'desc' : 'asc')) === 'desc' ? -1 : 1
    this.sortItems(filtered, sortBy, dir)

    const offset = this.parseCursor(opts.cursor)
    const page = filtered.slice(offset, offset + limit)
    return {
      items: page,
      nextCursor: offset + limit < filtered.length ? this.makeCursor(offset + limit) : undefined,
    }
  }

  async getItem(id: string): Promise<MediaItem> {
    if (this.normaliseId(id) === '/') {
      const root = await this.rootReal()
      return this.toItem(root, '/')
    }
    const abs = await this.physical(id)
    return this.toItem(abs, this.normaliseId(id))
  }

  async getStream(id: string): Promise<StreamDescriptor> {
    const item = await this.getItem(id)
    return {
      url: this.urls.stream(this.id, item.id, item.name),
      mime: item.mime,
      expiresAt: Date.now() + 5 * 60_000,
    }
  }

  async openStream(id: string, range?: { start: number; end?: number }): Promise<ByteStream> {
    const abs = await this.physical(id)
    const s = await stat(abs)
    if (!s.isFile()) throw new MediaError(400, 'not_a_file', '文件夹不能直接播放')
    const mime = mimeOf(basename(abs))
    if (!range) {
      return { stream: createReadStream(abs), size: s.size, mime }
    }
    const end = Math.min(range.end ?? s.size - 1, s.size - 1)
    if (range.start >= s.size) throw new MediaError(416, 'range_not_satisfiable', '超出文件长度')
    if (end < range.start) throw new MediaError(416, 'range_not_satisfiable', '范围不合法')
    const stream = createReadStream(abs, { start: range.start, end })
    return { stream, size: s.size, mime, range: { start: range.start, end } }
  }

  /** Local files can be handed to ffmpeg directly instead of being spooled. */
  async localPath(id: string): Promise<string | null> {
    try {
      return await this.physical(id)
    } catch {
      return null
    }
  }

  async getThumbnail(item: MediaItem, _size: ThumbSize): Promise<Thumbnail | null> {
    if (item.kind !== 'image' || item.bytes > IMAGE_LIMIT) return null
    const abs = await this.physical(item.id)
    const bytes = await readFile(abs)
    return { bytes, mime: item.mime, version: `${item.bytes}-${item.updatedAt}` }
  }

  async subtitles(item: MediaItem): Promise<Array<{ label: string; lang: string; name: string; id: string }>> {
    if (item.kind !== 'video') return []
    const dirAbs = dirname(await this.physical(item.id))
    const stem = basename(item.name, extname(item.name))
    const entries = await readdir(dirAbs).catch(() => [] as string[])
    const root = await this.rootReal()
    return (
      await Promise.all(
        entries
          .filter((name) => {
            if (!SUB_EXT[extname(name).toLowerCase()]) return false
            const base = basename(name, extname(name))
            return base === stem || base.startsWith(stem + '.')
          })
          .slice(0, 12)
          .map(async (name) => {
            const tail = name.slice(stem.length + 1)
            const lang = tail.includes('.') ? tail.split('.').at(-2)! : 'und'
            return {
              label: LANG_LABEL[lang] ?? tail,
              lang,
              name,
              id: '/' + relative(root, join(dirAbs, name)).split(sep).join('/'),
            }
          }),
      )
    )
  }

  async search(query: string, opts: Omit<ListOptions, 'parentId' | 'cursor'> = {}): Promise<PageResult<MediaItem>> {
    const needle = query.trim().toLowerCase()
    if (!needle) return { items: [] }
    const limit = Math.min(opts.limit ?? 100, 500)
    const root = await this.rootReal()
    const all = await this.walk(root, MAX_WALK)
    const matches = all.filter((abs) => basename(abs).toLowerCase().includes(needle)).slice(0, 500)
    const entries = await this.entriesOf(matches)
    const items = (
      await mapLimit(entries, 8, (entry) => this.toItem(entry.abs, entry.rel).catch(() => null))
    ).filter((i): i is MediaItem => i !== null)
    return { items: items.slice(0, limit), total: items.length }
  }

  async upload(
    parentId: string | null,
    file: { stream: NodeJS.ReadableStream; filename: string; mime: string },
  ): Promise<MediaItem> {
    this.readonly()
    const parent = this.normaliseId(parentId ?? '/')
    const parentAbs = parent === '/' ? await this.rootReal() : await this.resolve(parent)
    const name = this.safeName(file.filename)
    const dest = join(parentAbs, name)
    const temp = join(parentAbs, `.shelf-${randomBytes(6).toString('hex')}.part`)
    const handle = await open(temp, 'w')
    try {
      await pipeline(file.stream, handle.createWriteStream())
      await handle.close().catch(() => {})
    } catch (err) {
      await handle.close().catch(() => {})
      await rm(temp, { force: true })
      throw err
    }
    try {
      // `link` refuses to overwrite, so two concurrent uploads cannot clobber.
      await link(temp, dest)
      await unlink(temp)
    } catch (err) {
      const code = ioCode(err)
      if (code === 'EEXIST') {
        await rm(temp, { force: true })
        throw new MediaError(409, 'exists', '同名文件已存在')
      }
      if (code === 'EXDEV') {
        await copyFile(temp, dest, constants.COPYFILE_EXCL).then(
          () => unlink(temp),
          async (copyErr) => {
            await rm(temp, { force: true })
            if (ioCode(copyErr) === 'EEXIST') throw new MediaError(409, 'exists', '同名文件已存在')
            throw copyErr
          },
        )
      } else {
        await rm(temp, { force: true })
        throw err
      }
    }
    return this.toItem(dest, joinPath(parent, name))
  }

  async mkdir(parentId: string | null, name: string): Promise<MediaItem> {
    this.readonly()
    const parent = this.normaliseId(parentId ?? '/')
    const parentAbs = parent === '/' ? await this.rootReal() : await this.resolve(parent)
    const safe = this.safeName(name)
    const dest = join(parentAbs, safe)
    try {
      await mkdir(dest)
    } catch (err) {
      if (ioCode(err) === 'EEXIST') throw new MediaError(409, 'exists', '同名文件已存在')
      throw err
    }
    return this.toItem(dest, joinPath(parent, safe))
  }

  async getSubtitle(item: MediaItem, ref: string): Promise<string> {
    if (this.normaliseId(item.id) === '/') throw new MediaError(400, 'root_item', '这是来源根目录')
    const info = await this.subtitles(item)
    if (!info.some((s) => s.id === ref || s.name === ref)) {
      throw new MediaError(404, 'not_found', '字幕不见了')
    }
    const abs = await this.physical(ref)
    const s = await stat(abs)
    if (s.size > 5 * 1024 * 1024) throw new MediaError(413, 'too_large', '字幕文件太大')
    return readFile(abs, 'utf8')
  }

  async rename(id: string, newName: string): Promise<MediaItem> {
    this.readonly()
    const { parent, name } = await this.parentPath(id)
    const source = join(parent, name)
    if (!(await this.inside(source))) throw new MediaError(400, 'outside_root', '符号链接指向了根目录之外')
    const safe = this.safeName(newName)
    const dest = join(parent, safe)
    if (dest !== source) await this.assertFree(dest)
    await rename(source, dest)
    const parentRel = dirname(this.normaliseId(id))
    return this.toItem(dest, joinPath(parentRel, safe))
  }

  async remove(id: string): Promise<void> {
    this.readonly()
    const { parent, name } = await this.parentPath(id)
    const abs = join(parent, name)
    const s = await lstat(abs).catch(() => {
      throw new MediaError(404, 'not_found', '文件不见了')
    })
    if (s.isDirectory()) await rm(abs, { recursive: true })
    else await unlink(abs)
  }

  private readonly(): void {
    if (!this.capabilities.write) throw new MediaError(403, 'read_only', '这个来源只能看')
  }

  private safeName(name: string): string {
    const safe = assertSafeName(name)
    if (safe.startsWith('.shelf-')) throw new MediaError(400, 'invalid_name', '名字不能用 .shelf- 开头')
    return safe
  }

  private normaliseId(id: string): string {
    if (!id || id === '/') return '/'
    return id.startsWith('/') ? id : `/${id}`
  }

  private async relOf(abs: string): Promise<string> {
    return '/' + relative(await this.rootReal(), abs).split(sep).join('/')
  }

  private async entriesOf(paths: string[]): Promise<Array<{ abs: string; rel: string }>> {
    return Promise.all(paths.map(async (abs) => ({ abs, rel: await this.relOf(abs) })))
  }

  private async directEntries(parentAbs: string, parentId: string): Promise<Array<{ abs: string; rel: string }>> {
    const entries = await readdir(parentAbs, { withFileTypes: true })
    const out: Array<{ abs: string; rel: string }> = []
    for (const entry of entries) {
      if (entry.name.startsWith('.shelf-')) continue
      const abs = join(parentAbs, entry.name)
      if (entry.isSymbolicLink() && !(await this.inside(abs))) continue
      out.push({ abs, rel: joinPath(parentId, entry.name) })
    }
    return out
  }

  private async physical(id: string): Promise<string> {
    const { parent } = await this.parentPath(id)
    const abs = join(parent, basename(this.normaliseId(id)))
    if (!(await this.inside(abs))) throw new MediaError(400, 'outside_root', '符号链接指向了根目录之外')
    return abs
  }

  /** Resolves the containing folder, so a symlink's own name survives. */
  private async parentPath(id: string): Promise<{ parent: string; name: string }> {
    const normalised = this.normaliseId(id)
    const name = basename(normalised)
    if (normalised === '/' || name === '' || name === '.' || name === '..') {
      throw new MediaError(400, 'root_item', '这是来源根目录，不能改名或删除')
    }
    const parent = await this.resolve(dirname(normalised))
    const abs = join(parent, name)
    const root = await this.rootReal()
    if (abs !== root && !abs.startsWith(root + sep)) throw new MediaError(400, 'outside_root', '越过了来源根目录')
    return { parent, name }
  }

  private async rootReal(): Promise<string> {
    if (this.rootRealCache) return this.rootRealCache
    this.rootRealCache = await realpath(this.root)
    return this.rootRealCache
  }

  private async inside(abs: string): Promise<boolean> {
    let s
    try {
      s = await lstat(abs)
    } catch {
      throw new MediaError(404, 'not_found', '文件不见了')
    }
    const root = await this.rootReal()
    if (!s.isSymbolicLink()) return abs === root || abs.startsWith(root + sep)
    const real = await realpath(abs).catch(() => null)
    if (!real) return false
    return real === root || real.startsWith(root + sep)
  }

  private async resolve(id: string): Promise<string> {
    if (typeof id !== 'string' || !id.startsWith('/')) throw new MediaError(400, 'invalid_id', 'id 必须以 / 开头')
    const target = resolve(this.root, '.' + id)
    if (target !== this.root && !target.startsWith(this.root + sep)) {
      throw new MediaError(400, 'outside_root', '越过了来源根目录')
    }
    const root = await this.rootReal()
    let real: string
    try {
      real = await realpath(target)
    } catch {
      throw new MediaError(404, 'not_found', '文件不见了')
    }
    if (real !== root && !real.startsWith(root + sep)) {
      throw new MediaError(400, 'outside_root', '符号链接指向了根目录之外')
    }
    return real
  }

  private async toItem(abs: string, rel: string): Promise<MediaItem> {
    const s = await stat(abs)
    const name = basename(abs)
    const isDir = s.isDirectory()
    const mime = isDir ? 'inode/directory' : mimeOf(name)
    const meta = s.isFile() ? await this.metadata(abs, mime) : {}
    const children = isDir ? (await readdir(abs).catch(() => [])).filter((n) => !n.startsWith('.shelf-')).length : undefined
    const item: MediaItem = {
      id: rel,
      sourceId: this.id,
      parentId: rel === '/' ? null : dirname(rel),
      path: rel,
      name,
      kind: isDir ? 'folder' : kindOf(mime, name),
      mime,
      bytes: s.size,
      createdAt: s.birthtimeMs,
      updatedAt: s.mtimeMs,
      ...(children === undefined ? {} : { children }),
      ...meta,
    }
    if (item.kind === 'image') item.thumbUrl = this.urls.thumb(this.id, rel, 'md', `${s.size}-${s.mtimeMs}`)
    if (item.kind === 'video' || item.kind === 'audio') {
      item.posterUrl = this.urls.thumb(this.id, rel, 'lg', `${s.size}-${s.mtimeMs}`)
    }
    return item
  }

  private async metadata(abs: string, mime: string): Promise<CacheEntry> {
    const s = await stat(abs)
    const key = `${abs}:${s.size}:${s.mtimeMs}`
    const hit = this.cache.get(key)
    if (hit) return hit
    const out: CacheEntry = {}
    try {
      if (mime.startsWith('image/') && s.size <= IMAGE_LIMIT) {
        const info = await sharp(abs).metadata()
        if (info.width) out.width = info.width
        if (info.height) out.height = info.height
        const exif = await exifr.parse(abs, { pick: ['DateTimeOriginal'] }).catch(() => null)
        const taken = exif?.DateTimeOriginal
        if (taken instanceof Date && !Number.isNaN(taken.getTime())) out.takenAt = taken.getTime()
      } else if (mime.startsWith('audio/')) {
        const tags = await parseFile(abs, { duration: true, skipCovers: true }).catch(() => null)
        const common = tags?.common
        if (tags?.format.duration) out.durationSec = Math.round(tags.format.duration * 10) / 10
        if (common && (common.title || common.artist || common.album)) {
          out.audioMeta = {
            ...(common.title ? { title: common.title } : {}),
            ...(common.artist ? { artist: common.artist } : {}),
            ...(common.album ? { album: common.album } : {}),
            ...(common.trackNumber ? { trackNo: common.trackNumber } : {}),
          }
        }
      } else if (mime.startsWith('video/')) {
        const duration = await probeDuration(abs)
        if (duration) out.durationSec = duration
      }
    } catch {
      /* metadata is best effort; the item still lists */
    }
    if (this.cache.size > 5000) this.cache.clear()
    this.cache.set(key, out)
    return out
  }

  private sortItems(items: MediaItem[], by: ListOptions['sortBy'], dir: number): void {
    const value = (item: MediaItem): string | number => {
      switch (by) {
        case 'bytes': return item.bytes
        case 'updatedAt': return item.updatedAt
        case 'takenAt': return item.takenAt ?? item.updatedAt
        default: return item.name.toLowerCase()
      }
    }
    items.sort((a, b) => {
      const va = value(a)
      const vb = value(b)
      if (va === vb) return a.name.localeCompare(b.name, 'zh')
      return (va < vb ? -1 : 1) * dir
    })
  }

  private makeCursor(offset: number): string {
    return Buffer.from(String(offset)).toString('base64url')
  }

  private parseCursor(cursor?: string): number {
    if (!cursor) return 0
    const n = Number(Buffer.from(cursor, 'base64url').toString())
    return Number.isInteger(n) && n >= 0 ? n : 0
  }

  private async walk(root: string, cap: number): Promise<string[]> {
    const out: string[] = []
    const queue = [root]
    const seen = new Set<string>()
    while (queue.length && out.length < cap) {
      const dir = queue.shift()!
      const real = await realpath(dir).catch(() => null)
      if (!real || seen.has(real)) continue
      seen.add(real)
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (entry.name.startsWith('.shelf-')) continue
        const abs = join(dir, entry.name)
        if (entry.isSymbolicLink()) {
          if (!(await this.inside(abs))) continue
          const target = await stat(abs).catch(() => null)
          if (target?.isDirectory()) queue.push(abs)
          else if (target) out.push(abs)
          continue
        }
        if (entry.isDirectory()) queue.push(abs)
        else out.push(abs)
        if (out.length >= cap) break
      }
    }
    return out
  }

  private async assertFree(dest: string): Promise<void> {
    try {
      await lstat(dest)
      throw new MediaError(409, 'exists', '同名文件已存在')
    } catch (err) {
      if (err instanceof MediaError) throw err
    }
  }
}
