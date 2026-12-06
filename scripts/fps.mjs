import { chromium } from 'playwright'
import { homedir } from 'node:os'

const exe = process.env.CHROME ?? `${homedir()}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`
const BASE = process.env.BASE ?? 'http://127.0.0.1:3762'
const runs = []
const browser = await chromium.launch({ executablePath: exe })

for (let run = 0; run < 2; run++) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.goto(`${BASE}/photos`)
  await page.waitForTimeout(2500)
  const result = await page.evaluate(async () => {
    const scroller = document.querySelector('div[class*="overflow-y-auto"]')
    if (!scroller) return { error: 'no scroller' }
    await new Promise((r) => setTimeout(r, 500))
    const distance = scroller.scrollHeight - scroller.clientHeight
    const duration = 6000
    let frames = 0
    let worst = 0
    let last = performance.now()
    const start = last
    let position = 0
    await new Promise((done) => {
      const tick = (now) => {
        frames++
        worst = Math.max(worst, now - last)
        last = now
        const elapsed = now - start
        position = Math.min(distance, (distance * elapsed) / duration)
        scroller.scrollTop = position
        if (elapsed < duration) requestAnimationFrame(tick)
        else done()
      }
      requestAnimationFrame(tick)
    })
    const seconds = (performance.now() - start) / 1000
    return { fps: frames / seconds, frames, seconds, worst, distance, images: document.images.length }
  })
  runs.push(result)
  await page.close()
}
await browser.close()
console.log(JSON.stringify(runs, null, 2))
