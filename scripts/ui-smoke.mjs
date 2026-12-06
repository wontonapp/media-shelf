// 端到端手测：需要先起好服务，BASE=http://127.0.0.1:3762 node scripts/ui-smoke.mjs
// 会真的建目录、传文件、改名、删除，请指向测试库。
import { chromium } from 'playwright'
import { homedir } from 'node:os'
import { writeFileSync } from 'node:fs'

const BASE = process.env.BASE ?? 'http://127.0.0.1:3762'
const TOKEN = process.env.SHELF_TOKEN ?? ''
const exe = process.env.CHROME ?? `${homedir()}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`
const browser = await chromium.launch({ executablePath: exe })
const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
const problems = []
page.on('pageerror', (e) => problems.push(e.message))

if (TOKEN) {
  await page.goto(`${BASE}/login`)
  await page.fill('#token', TOKEN)
  await page.click('button[type=submit]')
  await page.waitForURL(`${BASE}/photos`)
}

await page.goto(`${BASE}/files`)
await page.getByRole('button', { name: '新建' }).click()
const folder = `冒烟${Date.now() % 10000}`
await page.fill('#prompt-input', folder)
await page.getByRole('button', { name: '建一个' }).click()
await page.getByText(folder).waitFor()

await page.getByText(folder).click()
await page.waitForURL(/\/files\/.+/)
await writeFileSync('/tmp/smoke-note.txt', 'hello shelf')
await page.locator('input[type=file]').setInputFiles('/tmp/smoke-note.txt')
await page.getByRole('button', { name: /^smoke-note\.txt$/ }).waitFor({ timeout: 15000 })

await page.locator('div.absolute.inset-x-0').filter({ hasText: 'smoke-note.txt' }).getByRole('button', { name: '更多操作' }).click()
await page.getByRole('button', { name: '重命名' }).click()
await page.fill('#prompt-input', 'renamed.txt')
await page.getByRole('button', { name: '确定' }).click()
await page.getByRole('button', { name: /^renamed\.txt$/ }).waitFor()

await page.locator('div.absolute.inset-x-0').filter({ hasText: 'renamed.txt' }).getByRole('button', { name: '更多操作' }).click()
await page.getByRole('button', { name: '删除' }).click()
await page.getByRole('dialog').getByRole('button', { name: '删除' }).click()
await page.getByRole('dialog').waitFor({ state: 'detached' })
const rowGone = await page
  .getByRole('button', { name: /^renamed\.txt$/ })
  .waitFor({ state: 'detached', timeout: 5000 })
  .then(() => true)
  .catch(() => false)
if (!rowGone) problems.push('删除后行还在')

await page.goto(`${BASE}/photos`)
await page.locator('main button[aria-label$=".jpg"]').first().click()
await page.locator('.yarl__root').waitFor()
await page.keyboard.press('Escape')

await page.goto(`${BASE}/music`)
await page.locator('li button').first().click()
await page.waitForTimeout(800)
const playing = await page.evaluate(() => !document.querySelector('audio')?.paused)
if (!playing) problems.push('音乐没开始播')

await page.goto(`${BASE}/video`)
await page.locator('main .grid button').first().click()
await page.locator('video').waitFor()
await page.waitForTimeout(1200)
const advanced = await page.evaluate(() => (document.querySelector('video')?.currentTime ?? 0) > 0.5)
if (!advanced) problems.push('影视没在播')

await browser.close()
console.log(problems.length ? `问题：\n${problems.join('\n')}` : 'ui smoke ok')
process.exit(problems.length ? 1 : 0)
