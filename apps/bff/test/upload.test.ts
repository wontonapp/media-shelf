import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'

import { startApp, type Harness } from './harness'

let h: Harness

afterEach(async () => {
  await h?.close()
})

function multipart(parts: Array<{ name: string; value?: string; file?: { name: string; mime: string; data: Buffer } }>): Buffer {
  const boundary = '----shelf-test'
  const chunks: Buffer[] = []
  for (const part of parts) {
    if (part.file) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"; filename="${part.file.name}"\r\nContent-Type: ${part.file.mime}\r\n\r\n`,
        ),
        part.file.data,
        Buffer.from('\r\n'),
      )
    } else {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`))
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return Buffer.concat(chunks)
}

function upload(body: Buffer, query = '') {
  return h.app.inject({
    method: 'POST',
    url: `/api/sources/local/upload${query}`,
    payload: body,
    headers: { 'content-type': 'multipart/form-data; boundary=----shelf-test' },
  })
}

describe('upload framing', () => {
  it('honours a parentId field that arrives after the file', async () => {
    h = await startApp()
    const folder = (await h.app.inject({ method: 'POST', url: '/api/sources/local/folders', payload: { name: '收件箱' } }))
      .json<{ id: string }>()
    const res = await upload(
      multipart([
        { name: 'file', file: { name: 'late.txt', mime: 'text/plain', data: Buffer.from('hello') } },
        { name: 'parentId', value: folder.id },
      ]),
    )
    expect(res.statusCode).toBe(200)
    expect((res.json() as { parentId: string }).parentId).toBe(folder.id)
    expect(await readFile(join(h.root, '收件箱', 'late.txt'), 'utf8')).toBe('hello')
  })

  it('also takes the parent from the query string', async () => {
    h = await startApp()
    const folder = (await h.app.inject({ method: 'POST', url: '/api/sources/local/folders', payload: { name: 'q' } }))
      .json<{ id: string }>()
    const res = await upload(
      multipart([{ name: 'file', file: { name: 'via-query.txt', mime: 'text/plain', data: Buffer.from('q') } }]),
      `?parentId=${encodeURIComponent(folder.id)}`,
    )
    expect(res.statusCode).toBe(200)
    expect(await readFile(join(h.root, 'q', 'via-query.txt'), 'utf8')).toBe('q')
  })

  it('rejects an upload over the limit without keeping the partial file', async () => {
    h = await startApp({ MAX_UPLOAD_MB: '1' })
    const big = Buffer.alloc(1024 * 1024 + 250_000, 1)
    const res = await upload(multipart([{ name: 'file', file: { name: 'big.bin', mime: 'application/octet-stream', data: big } }]))
    expect(res.statusCode).toBe(413)
    await expect(readFile(join(h.root, 'big.bin'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('lets exactly one of two concurrent same-name uploads win', async () => {
    h = await startApp()
    const one = multipart([{ name: 'file', file: { name: 'same.bin', mime: 'application/octet-stream', data: Buffer.alloc(1024 * 512, 1) } }])
    const two = multipart([{ name: 'file', file: { name: 'same.bin', mime: 'application/octet-stream', data: Buffer.alloc(1024 * 512, 2) } }])
    const [a, b] = await Promise.all([upload(one), upload(two)])
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409])
    expect((await readFile(join(h.root, 'same.bin'))).length).toBe(1024 * 512)
  })

  it('keeps internal temp names out of the library', async () => {
    h = await startApp()
    const res = await upload(
      multipart([{ name: 'file', file: { name: '.shelf-mine.txt', mime: 'text/plain', data: Buffer.from('x') } }]),
    )
    expect(res.statusCode).toBe(400)
  })
})

describe('pdf thumbnails', () => {
  it('renders the first page of a pdf', async () => {
    h = await startApp()
    const pdf = [
      '%PDF-1.4',
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
      '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj',
      'trailer<</Root 1 0 R/Size 4>>',
      '%%EOF',
    ].join('\n')
    await writeFile(join(h.root, 'page.pdf'), pdf)
    const res = await h.app.inject({ url: h.signer.urls.thumb('local', '/page.pdf', 'sm', 'v1') })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/jpeg')
    expect(res.rawPayload.length).toBeGreaterThan(300)
  })

  it('renders an extremely tall page without a giant canvas', async () => {
    h = await startApp()
    const pdf = [
      '%PDF-1.4',
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
      '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 1000000]>>endobj',
      'trailer<</Root 1 0 R/Size 4>>',
      '%%EOF',
    ].join('\n')
    await writeFile(join(h.root, 'tall.pdf'), pdf)
    const res = await h.app.inject({ url: h.signer.urls.thumb('local', '/tall.pdf', 'sm', 'v1') })
    expect(res.statusCode).toBe(200)
    const meta = await sharp(res.rawPayload).metadata()
    expect(meta.height).toBeLessThanOrEqual(2560)
  })

  it('keeps pdf viewer-friendly headers', async () => {
    h = await startApp()
    const pdf = ['%PDF-1.4', '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj', '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj', '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj', 'trailer<</Root 1 0 R/Size 4>>', '%%EOF'].join('\n')
    await writeFile(join(h.root, 'view.pdf'), pdf)
    const res = await h.app.inject({ url: h.signer.sign('stream', 'local', '/view.pdf') })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-disposition']).toContain('inline')
    expect(res.headers['content-security-policy']).toBeUndefined()
  })

  it('404s a broken pdf instead of failing the request', async () => {
    h = await startApp()
    await writeFile(join(h.root, 'broken.pdf'), 'not a pdf at all')
    const res = await h.app.inject({ url: h.signer.urls.thumb('local', '/broken.pdf', 'sm', 'v1') })
    expect(res.statusCode).toBe(404)
  })
})
