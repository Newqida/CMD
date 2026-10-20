// Screenshots of single template cards on /inventory/templates: IDS=a,b,c → OUT_DIR/tpl-<id>.png
import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE ?? 'http://127.0.0.1:28808'
const OUT = process.env.OUT_DIR ?? './out'
const IDS = (process.env.IDS ?? '').split(',').filter(Boolean)
fs.mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
await page.goto(`${BASE}/login`)
await page.fill('input[type="text"]', process.env.SMOKE_USER ?? '')
await page.fill('input[type="password"]', process.env.SMOKE_PASSWORD ?? '')
await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 }), page.keyboard.press('Enter')])
await page.evaluate(() => { localStorage.setItem('theme', 'dark') })
await page.goto(`${BASE}/inventory/templates`, { waitUntil: 'load' })
await page.waitForTimeout(1500)
for (const id of IDS) {
  const el = page.locator(`[id="${id}"]`)
  await el.scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await el.screenshot({ path: `${OUT}/tpl-${id}.png` })
  console.log(id)
}
await browser.close()
