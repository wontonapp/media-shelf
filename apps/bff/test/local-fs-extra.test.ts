import { Readable } from 'node:stream'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { LocalFsAdapter } from '../src/adapters/local-fs'
import { testUrls } from './local-case'

const made: string[] = []

async function adapter(over: { write?: boolean } = {}): Promise<{ root: string; source: LocalFsAdapter }> {
  const root = await mkdtemp(join(tmpdir(), 'shelf-extra-'))
  made.push(root)
  return { root, source: new LocalFsAdapter({ id: 'local', label: 'x', root, urls: testUrls, capabilities: { write: over.write } }) }
}

afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('readonly adapter', () => {
  it('refuses writes even when called directly', async () => {
    const { source } = await adapter()
    await expect(source.mkdir(null, 'x')).rejects.toMatchObject({ status: 403 })
    await expect(
      source.upload(null, { stream: Readable.from(Buffer.from('x')), filename: 'a.txt', mime: 'text/plain' }),
    ).rejects.toMatchObject({ status: 403 })
  })
})

describe('root protection', () => {
  it('400s a subtitle lookup on the root', async () => {
    const { source } = await adapter()
    const root = await source.getItem('/')
    await expect(source.getSubtitle(root, 'x.srt')).rejects.toMatchObject({ status: 400 })
  })
})

describe('recursive listing', () => {
  it('walks only the requested folder', async () => {
    const { root, source } = await adapter()
    await mkdir(join(root, 'album'))
    await writeFile(join(root, 'album', 'inside.txt'), 'x')
    await writeFile(join(root, 'outside.txt'), 'y')
    const page = await source.list({ parentId: '/album', recursive: true, limit: 100 })
    expect(page.items.map((item) => item.id)).toEqual(['/album/inside.txt'])
  })
})

describe('root mount', () => {
  it('reports missing instead of crashing and recovers later', async () => {
    const root = join(await mkdtemp(join(tmpdir(), 'shelf-extra-')), 'not-yet')
    made.push(root)
    const source = new LocalFsAdapter({ id: 'local', label: 'x', root, urls: testUrls })
    expect((await source.healthCheck()).ok).toBe(false)
    await mkdir(root)
    expect((await source.healthCheck()).ok).toBe(true)
  })
})

describe('search', () => {
  it('finds by name', async () => {
    const { root, source } = await adapter()
    await writeFile(join(root, 'find-me.txt'), 'x')
    const page = await source.search('find-me')
    expect(page.items.map((item) => item.id)).toEqual(['/find-me.txt'])
  })
})

describe('subtitle matching', () => {
  it('does not attach a same-prefix subtitle from another film', async () => {
    const { root, source } = await adapter()
    await writeFile(join(root, '片.mp4'), 'v')
    await writeFile(join(root, '片.srt'), '1\n00:00:00,000 --> 00:00:01,000\n主\n')
    await writeFile(join(root, '片尾曲.srt'), '1\n00:00:00,000 --> 00:00:01,000\n尾\n')
    const item = await source.getItem('/片.mp4')
    const tracks = await source.subtitles(item)
    expect(tracks.map((t) => t.name)).toContain('片.srt')
    expect(tracks.map((t) => t.name)).not.toContain('片尾曲.srt')
  })
})

describe('walking symlinks', () => {
  it('does not loop on a directory link that points back up', async () => {
    const { root, source } = await adapter()
    await mkdir(join(root, 'album'))
    await writeFile(join(root, 'album', 'in.txt'), 'x')
    await symlink(join(root, 'album'), join(root, 'album', 'self'))
    const page = await source.list({ recursive: true, limit: 500 })
    expect(page.items.map((item) => item.name)).toContain('in.txt')
  })
})
