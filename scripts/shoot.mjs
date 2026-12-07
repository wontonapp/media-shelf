import { chromium } from 'playwright'
import { homedir } from 'node:os'
import { mkdir } from 'node:fs/promises'

const BASE = process.env.BASE ?? 'http://127.0.0.1:3762'
const OUT = process.env.SHOTS ?? 'shots'
const exe = process.env.CHROME ?? `${homedir()}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`
await mkdir(OUT, { recursive: true })
const browser = await chromium.launch({ executablePath: exe })
const errors = []

async function shots(name, scheme) {
  const ctx = await browser.newContext({
    viewport: name.startsWith('mobile') ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    colorScheme: scheme,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  })
  const page = await ctx.newPage()
  page.on('console', (m) => m.type() === 'error' && errors.push(`[${name}] ${m.text()}`))
  page.on('pageerror', (e) => errors.push(`[${name}] ${e.message}`))

  const settle = async () => {
    await page.waitForTimeout(400)
    await page.evaluate(() =>
      Promise.all(
        [...document.images].filter((img) => !img.complete).map((img) => new Promise((done) => {
          img.onload = img.onerror = done
        })),
      ),
    ).catch(() => {})
    await page.waitForTimeout(300)
  }
  const shot = async (file) => {
    await settle()
    await page.screenshot({ path: `${OUT}/${file}`, fullPage: false })
  }

  await page.goto(`${BASE}/photos`)
  await page.waitForSelector('button[aria-label$=".jpg"]', { timeout: 15000 })
  await page.waitForTimeout(1200)
  await shot(`${name}-photos.png`)

  await page.goto(`${BASE}/files`)
  await page.waitForSelector('main', { timeout: 10000 })
  await page.waitForTimeout(800)
  await shot(`${name}-files.png`)

  await page.goto(`${BASE}/music`)
  await page.waitForSelector('audio', { state: 'attached' })
  const track = page.locator('li button').first()
  await track.click()
  await page.waitForTimeout(700)
  await shot(`${name}-music.png`)

  await page.goto(`${BASE}/video`)
  await page.waitForTimeout(1200)
  await shot(`${name}-video.png`)

  const play = page.locator('main .grid button').first()
  await play.click()
  await page.waitForURL(/\/video\/.+/, { timeout: 10000 })
  await page.waitForTimeout(2000)
  await shot(`${name}-video-detail.png`)
  await ctx.close()
}

for (const scheme of ['light', 'dark']) {
  await shots(`mobile-${scheme}`, scheme)
  await shots(`desktop-${scheme}`, scheme)
}
await browser.close()
console.log(errors.length ? errors.join('\n') : 'no console errors')
