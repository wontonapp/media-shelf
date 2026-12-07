import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import sharp from 'sharp'

import type { MediaItem, MediaUrls } from '@media-shelf/adapter-core'

import { LocalFsAdapter } from '../src/adapters/local-fs'
import type { ContractCase, ContractSeed } from '@media-shelf/adapter-core/contract'

export const testUrls: MediaUrls = {
  stream: (sid, id) => `/m/stream/${sid}/${encodeURIComponent(id)}`,
  download: (sid, id) => `/m/download/${sid}/${encodeURIComponent(id)}`,
  thumb: (sid, id, size) => `/m/thumb-${size}/${sid}/${encodeURIComponent(id)}`,
}

function seedItem(over: Partial<MediaItem> & Pick<MediaItem, 'id' | 'path' | 'name' | 'kind' | 'mime'>): MediaItem {
  const at = Date.parse('2026-01-02T03:04:05Z')
  return {
    sourceId: 'local',
    parentId: '/',
    bytes: 1,
    createdAt: at,
    updatedAt: at,
    ...over,
  }
}

async function png(width: number, height: number, tint: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: tint } }).png().toBuffer()
}

async function makeVideo(path: string): Promise<void> {
  execFileSync(
    'ffmpeg',
    ['-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=10', '-pix_fmt', 'yuv420p', '-y', path],
    { stdio: 'ignore' },
  )
}

async function makeAudio(path: string): Promise<void> {
  execFileSync('ffmpeg', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-y', path], { stdio: 'ignore' })
}

export async function localCase(): Promise<ContractCase> {
  const root = await mkdtemp(join(tmpdir(), 'shelf-local-'))
  await mkdir(join(root, 'album'))
  const imageBytes = await png(40, 30, '#c33')
  const imageBBytes = await png(30, 40, '#3c3')
  await writeFile(join(root, 'a-cat.png'), imageBytes)
  await writeFile(join(root, 'b-dog.png'), imageBBytes)
  await writeFile(join(root, 'album', 'nested.png'), await png(20, 20, '#33c'))
  await writeFile(join(root, 'e-note.txt'), 'hello note\n')
  await makeVideo(join(root, 'c-clip.mp4'))
  await makeAudio(join(root, 'd-song.mp3'))
  await writeFile(join(root, 'c-clip.srt'), '1\n00:00:00,500 --> 00:00:01,500\n嗨\n')
  const videoBytes = await readFile(join(root, 'c-clip.mp4'))
  const audioBytes = await readFile(join(root, 'd-song.mp3'))
  const at = Date.parse('2026-01-02T03:04:05Z')

  const seed: ContractSeed = {
    folder: seedItem({ id: '/album', path: '/album', name: 'album', kind: 'folder', mime: 'inode/directory', bytes: 0 }),
    nestedImage: seedItem({ id: '/album/nested.png', parentId: '/album', path: '/album/nested.png', name: 'nested.png', kind: 'image', mime: 'image/png' }),
    image: seedItem({ id: '/a-cat.png', path: '/a-cat.png', name: 'a-cat.png', kind: 'image', mime: 'image/png', bytes: imageBytes.length }),
    imageB: seedItem({ id: '/b-dog.png', path: '/b-dog.png', name: 'b-dog.png', kind: 'image', mime: 'image/png', bytes: imageBBytes.length }),
    video: seedItem({ id: '/c-clip.mp4', path: '/c-clip.mp4', name: 'c-clip.mp4', kind: 'video', mime: 'video/mp4', bytes: videoBytes.length, updatedAt: at }),
    audio: seedItem({ id: '/d-song.mp3', path: '/d-song.mp3', name: 'd-song.mp3', kind: 'audio', mime: 'audio/mpeg', bytes: audioBytes.length }),
    document: seedItem({ id: '/e-note.txt', path: '/e-note.txt', name: 'e-note.txt', kind: 'document', mime: 'text/plain', bytes: 11 }),
    imageBytes,
    videoBytes,
  }

  return {
    adapter: new LocalFsAdapter({ id: 'local', label: '测试', root, urls: testUrls, capabilities: { write: true } }),
    seed,
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}
