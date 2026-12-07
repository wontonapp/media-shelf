import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'

import { loadConfig, type Config } from '../src/config'
import { createSigner, type Signer } from '../src/sign'
import { build } from '../src/server'

const SECRET = 'test-secret-test-secret-test-secret'

export interface Harness {
  root: string
  data: string
  outside: string
  config: Config
  signer: Signer
  app: FastifyInstance
  close(): Promise<void>
}

export async function startApp(over: Record<string, string> = {}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'shelf-api-'))
  const data = await mkdtemp(join(tmpdir(), 'shelf-data-'))
  const outside = await mkdtemp(join(tmpdir(), 'shelf-outside-'))
  await writeFile(join(root, 'photo.png'), await sharp({ create: { width: 60, height: 40, channels: 3, background: '#a33' } }).png().toBuffer())
  await writeFile(join(root, 'cat.mp4'), Buffer.alloc(1024 * 1024, 7))
  await writeFile(join(root, 'empty.bin'), Buffer.alloc(0))
  await writeFile(join(root, 'cat.srt'), '1\n00:00:00,500 --> 00:00:01,500\n你好\n')
  await writeFile(join(root, 'note.md'), '# 标题\n\n正文\n')
  await writeFile(join(root, 'locked.txt'), '锁住的\n')
  await writeFile(join(root, 'page.html'), '<!doctype html><html><body><script>alert(1)</script>hi</body></html>')
  await writeFile(
    join(root, 'icon.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>',
  )
  const config = loadConfig({
    MEDIA_ROOT: root,
    DATA_DIR: data,
    SIGNING_SECRET: SECRET,
    AUTH_MODE: 'none',
    ...over,
  })
  const signer = createSigner(config.signingSecret, '')
  const app = await build(config)
  return {
    root,
    data,
    outside,
    config,
    signer,
    app,
    async close() {
      await app.close()
      await rm(root, { recursive: true, force: true })
      await rm(data, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    },
  }
}

export const id64 = (id: string): string => Buffer.from(id).toString('base64url')
