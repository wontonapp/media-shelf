import { chmod, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { LocalFsAdapter } from '../src/adapters/local-fs'
import { id64, startApp, type Harness } from './harness'

let h: Harness

afterEach(async () => {
  await h?.close()
  vi.restoreAllMocks()
})

describe('root item', () => {
  it('refuses to delete the source root', async () => {
    h = await startApp()
    const res = await h.app.inject({ method: 'DELETE', url: `/api/sources/local/items/${id64('/')}` })
    expect(res.statusCode).toBe(400)
    expect((await readFile(join(h.root, 'photo.png'))).length).toBeGreaterThan(0)
  })

  it('refuses to rename the source root', async () => {
    h = await startApp()
    const res = await h.app.inject({
      method: 'PATCH',
      url: `/api/sources/local/items/${id64('/')}`,
      payload: { name: 'elsewhere' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('refuses to stream the root as a file', async () => {
    h = await startApp()
    const res = await h.app.inject({ url: h.signer.sign('stream', 'local', '/') })
    expect(res.statusCode).toBe(400)
  })
})

describe('dot and parent ids', () => {
  const ids = ['//', '/.', '/..', '/相册/..']

  it('never deletes or renames the library through a dot segment', async () => {
    h = await startApp()
    await mkdir(join(h.root, '相册'))
    await writeFile(join(h.root, '相册', '里的.txt'), 'x')
    for (const id of ids) {
      const deleted = await h.app.inject({ method: 'DELETE', url: `/api/sources/local/items/${id64(id)}` })
      expect(deleted.statusCode).toBe(400)
      const renamed = await h.app.inject({ method: 'PATCH', url: `/api/sources/local/items/${id64(id)}`, payload: { name: 'x' } })
      expect(renamed.statusCode).toBe(400)
    }
    expect((await readFile(join(h.root, '相册', '里的.txt'), 'utf8')).length).toBeGreaterThan(0)
  })

  it('does not answer the library through a dot segment', async () => {
    h = await startApp()
    await mkdir(join(h.root, '相册'))
    for (const id of ids) {
      const res = await h.app.inject({ url: `/api/sources/local/items/${id64(id)}` })
      expect(res.statusCode).toBe(400)
    }
  })
})

describe('LOCAL_READONLY', () => {
  it('blocks every write endpoint, not just the buttons', async () => {
    h = await startApp({ LOCAL_READONLY: '1' })
    const make = await h.app.inject({ method: 'POST', url: '/api/sources/local/folders', payload: { name: '新目录' } })
    expect(make.statusCode).toBe(403)

    const uploaded = await h.app.inject({
      method: 'POST',
      url: '/api/sources/local/upload',
      payload: Buffer.concat([
        Buffer.from('--b\r\nContent-Disposition: form-data; name="file"; filename="x.txt"\r\nContent-Type: text/plain\r\n\r\nhi\r\n'),
        Buffer.from('--b--\r\n'),
      ]),
      headers: { 'content-type': 'multipart/form-data; boundary=b' },
    })
    expect(uploaded.statusCode).toBe(403)
    expect((await h.app.inject({ method: 'PATCH', url: `/api/sources/local/items/${id64('/note.md')}`, payload: { name: 'y.md' } })).statusCode).toBe(403)
    expect((await h.app.inject({ method: 'DELETE', url: `/api/sources/local/items/${id64('/note.md')}` })).statusCode).toBe(403)
    expect((await h.app.inject({ url: '/api/sources/local/items' })).statusCode).toBe(200)
  })
})

describe('symlinks', () => {
  it('keeps links that stay inside and drops ones that leave the root', async () => {
    h = await startApp()
    await mkdir(join(h.root, 'real-dir'))
    await writeFile(join(h.root, 'real-dir', 'inner.txt'), 'inner')
    await writeFile(join(h.outside, 'secret.txt'), 'outside')
    await symlink(join(h.root, 'real-dir'), join(h.root, 'link-in'))
    await symlink(join(h.outside), join(h.root, 'link-out'))
    await symlink(join(h.outside, 'secret.txt'), join(h.root, 'file-out.txt'))

    const names = (await h.app.inject({ url: '/api/sources/local/items?limit=500' })).json<{ items: Array<{ name: string }> }>()
      .items.map((i) => i.name)
    expect(names).toContain('link-in')
    expect(names).not.toContain('link-out')
    expect(names).not.toContain('file-out.txt')

    const walked = (await h.app.inject({ url: '/api/sources/local/items?recursive=1&limit=500' })).json<{
      items: Array<{ name: string; id: string }>
    }>().items
    expect(walked.map((i) => i.id)).toContain('/link-in/inner.txt')
    expect(walked.map((i) => i.name)).not.toContain('secret.txt')
  })

  it('deletes the link, not the folder behind it', async () => {
    h = await startApp()
    await mkdir(join(h.root, 'real-dir'))
    await writeFile(join(h.root, 'real-dir', 'inner.txt'), 'inner')
    await symlink(join(h.root, 'real-dir'), join(h.root, 'link-in'))

    const res = await h.app.inject({ method: 'DELETE', url: `/api/sources/local/items/${id64('/link-in')}` })
    expect(res.statusCode).toBe(204)
    expect((await h.app.inject({ url: `/api/sources/local/items/${id64('/real-dir')}` })).statusCode).toBe(200)
    expect((await h.app.inject({ url: `/api/sources/local/items/${id64('/link-in')}` })).statusCode).toBe(404)
  })

  it('removes an outside link itself and leaves the target', async () => {
    h = await startApp()
    await writeFile(join(h.outside, 'keep.txt'), 'keep')
    await symlink(join(h.outside, 'keep.txt'), join(h.root, 'file-out.txt'))
    const res = await h.app.inject({ method: 'DELETE', url: `/api/sources/local/items/${id64('/file-out.txt')}` })
    expect(res.statusCode).toBe(204)
    expect((await readFile(join(h.outside, 'keep.txt'), 'utf8')).length).toBeGreaterThan(0)
  })

  it('refuses to rename a link whose target escapes the root', async () => {
    h = await startApp()
    await writeFile(join(h.outside, 'far.txt'), 'far')
    await symlink(join(h.outside, 'far.txt'), join(h.root, 'far-out.txt'))
    const res = await h.app.inject({
      method: 'PATCH',
      url: `/api/sources/local/items/${id64('/far-out.txt')}`,
      payload: { name: 'far-renamed.txt' },
    })
    expect(res.statusCode).toBe(400)
  })

  it('renames the link itself', async () => {
    h = await startApp()
    await mkdir(join(h.root, 'real-dir'))
    await symlink(join(h.root, 'real-dir'), join(h.root, 'link-in'))
    const res = await h.app.inject({
      method: 'PATCH',
      url: `/api/sources/local/items/${id64('/link-in')}`,
      payload: { name: 'link-renamed' },
    })
    expect(res.statusCode).toBe(200)
    expect((await h.app.inject({ url: `/api/sources/local/items/${id64('/real-dir')}` })).statusCode).toBe(200)
    expect((await h.app.inject({ url: `/api/sources/local/items/${id64('/link-renamed')}` })).statusCode).toBe(200)
  })

  it('works when MEDIA_ROOT itself is a symlink', async () => {
    const outer = await startApp()
    h = outer
    const linked = join(outer.data, 'mount')
    await symlink(outer.root, linked)
    const adapter = new LocalFsAdapter({ id: 'local', label: 'linked', root: linked, urls: outer.signer.urls })
    const page = await adapter.list({ limit: 500 })
    expect(page.items.every((item) => item.path.startsWith('/') && !item.path.includes('..'))).toBe(true)
    expect(page.items.map((item) => item.name)).toContain('photo.png')
    const walked = await adapter.list({ recursive: true, limit: 500 })
    const photo = walked.items.find((item) => item.name === 'photo.png')
    expect(photo?.id).toBe('/photo.png')
    expect((await adapter.search('photo')).items.map((item) => item.id)).toContain('/photo.png')
    expect((await adapter.getItem('/photo.png')).name).toBe('photo.png')
  })
})

describe('range edges', () => {
  it('answers a suffix range on an empty file with 416 and a size header', async () => {
    h = await startApp()
    const res = await h.app.inject({ url: h.signer.sign('stream', 'local', '/empty.bin'), headers: { range: 'bytes=-10' } })
    expect(res.statusCode).toBe(416)
    expect(res.headers['content-range']).toBe('bytes */0')
  })

  it('carries Content-Range on every 416', async () => {
    h = await startApp()
    const res = await h.app.inject({
      url: h.signer.sign('stream', 'local', '/cat.mp4'),
      headers: { range: 'bytes=9999999-' },
    })
    expect(res.statusCode).toBe(416)
    expect(res.headers['content-range']).toBe(`bytes */${1024 * 1024}`)
  })

  it('does not open a stream for a 304', async () => {
    h = await startApp()
    const url = h.signer.sign('stream', 'local', '/cat.mp4')
    const first = await h.app.inject({ url })
    const etag = first.headers.etag as string
    expect(etag).toBeTruthy()
    const spy = vi.spyOn(LocalFsAdapter.prototype, 'openStream')
    const second = await h.app.inject({ url, headers: { 'if-none-match': etag } })
    expect(second.statusCode).toBe(304)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('active types and markdown', () => {
  it('sandboxes every stream and forces active types to download', async () => {
    h = await startApp()
    for (const name of ['icon.svg', 'page.html']) {
      const res = await h.app.inject({ url: h.signer.sign('stream', 'local', `/${name}`) })
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-security-policy']).toContain('sandbox')
      expect(res.headers['content-disposition']).toContain('attachment')
    }
    const png = await h.app.inject({ url: h.signer.sign('stream', 'local', '/photo.png') })
    expect(png.headers['content-security-policy']).toContain('sandbox')
    expect(png.headers['content-disposition']).toContain('inline')
  })
})

describe('text preview', () => {
  it('reports a read failure instead of returning partial text', async () => {
    h = await startApp()
    await chmod(join(h.root, 'locked.txt'), 0o000)
    const res = await h.app.inject({ url: `/api/sources/local/items/${id64('/locked.txt')}/text` })
    expect(res.statusCode).toBe(502)
  })
})

describe('login hardening', () => {
  it('rejects backslash and control-character redirects', async () => {
    h = await startApp({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    const slash = await h.app.inject({ method: 'POST', url: '/login', payload: { token: 'open-sesame', next: '/\\evil.example.com' } })
    expect(slash.headers.location).toBe('/photos')
    const control = await h.app.inject({ method: 'POST', url: '/login', payload: { token: 'open-sesame', next: '/x\u0001y' } })
    expect(control.headers.location).toBe('/photos')
  })

  it('accepts only a strict Bearer header', async () => {
    h = await startApp({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    expect((await h.app.inject({ url: '/api/config', headers: { authorization: 'BearerX open-sesame' } })).statusCode).toBe(401)
    expect((await h.app.inject({ url: '/api/config', headers: { authorization: 'Bearer  open-sesame' } })).statusCode).toBe(401)
    expect((await h.app.inject({ url: '/api/config', headers: { authorization: 'Bearer open-sesame' } })).statusCode).toBe(200)
  })

  it('does not expose /login-like paths', async () => {
    h = await startApp({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    const res = await h.app.inject({ url: '/loginx' })
    expect(res.statusCode).toBe(302)
  })
  it('rate limits failed bearer guesses too', async () => {
    h = await startApp({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    let last = 0
    for (let i = 0; i < 11; i++) {
      last = (await h.app.inject({ url: '/api/config', headers: { authorization: `Bearer wrong-${i}` } })).statusCode
    }
    expect(last).toBe(429)
    const good = await h.app.inject({ url: '/api/config', headers: { authorization: 'Bearer open-sesame' } })
    expect(good.statusCode).toBe(429)
  })

  it('rate limits failed logins', async () => {
    h = await startApp({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    let last: number = 0
    for (let i = 0; i < 11; i++) {
      const res = await h.app.inject({ method: 'POST', url: '/login', payload: { token: 'nope' } })
      last = res.statusCode
    }
    expect(last).toBe(429)
    const good = await h.app.inject({ method: 'POST', url: '/login', payload: { token: 'open-sesame' } })
    expect(good.statusCode).toBe(429)
  })

  it('escapes the next value fully into the login form', async () => {
    h = await startApp({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    const res = await h.app.inject({ method: 'POST', url: '/login', payload: { token: 'nope', next: '/x?a=1&b="2"' } })
    expect(res.body).toContain('&amp;')
    expect(res.body).toContain('&quot;')
  })

  it('does not trust X-Forwarded-Proto by default', async () => {
    h = await startApp({ AUTH_MODE: 'token', AUTH_TOKEN: 'open-sesame' })
    const res = await h.app.inject({
      method: 'POST',
      url: '/login',
      payload: { token: 'open-sesame' },
      headers: { 'x-forwarded-proto': 'https' },
    })
    expect(String(res.headers['set-cookie'])).not.toMatch(/secure/i)
  })

  it('turns non-string bodies into 400s', async () => {
    h = await startApp()
    const patch = await h.app.inject({
      method: 'PATCH',
      url: `/api/sources/local/items/${id64('/note.md')}`,
      payload: { name: 123 },
    })
    expect(patch.statusCode).toBe(400)
    const folder = await h.app.inject({ method: 'POST', url: '/api/sources/local/folders', payload: { name: 456 } })
    expect(folder.statusCode).toBe(400)
    const login = await h.app.inject({ method: 'POST', url: '/login', payload: { token: 123 } })
    expect(login.statusCode).toBe(401)
  })
})
