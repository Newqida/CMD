// Screenshots of the main pages in every theme (Main / Graphite / Japan) × light / dark × desktop / phone.
// Signs in with SMOKE_USER / SMOKE_PASSWORD (the smoke test account). Output: OUT_DIR/<theme>-<mode>-<size>-<page>.png
//   docker run --rm --network host -v "$PWD/scripts/screenshots:/s" -e BASE=http://127.0.0.1:28808 \
//     -e SMOKE_USER -e SMOKE_PASSWORD -e OUT_DIR=/s/out mcr.microsoft.com/playwright:v1.56.1-noble \
//     sh -c "cd /s && npm i --no-save playwright@1.56.1 >/dev/null && node shoot.mjs"
import { chromium } from 'playwright'
import fs from 'node:fs'

const BASE = process.env.BASE ?? 'http://127.0.0.1:28808'
const OUT = process.env.OUT_DIR ?? './out'
const PAGES = (process.env.PAGES ?? '/,/infrastructure,/network,/inventory,/settings?tab=appearance').split(',')
const THEMES = (process.env.THEMES ?? 'main,graphite,japan').split(',')
const MODES = (process.env.MODES ?? 'dark,light').split(',')
const SIZES = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } }
const ONLY = process.env.SIZES ? process.env.SIZES.split(',') : Object.keys(SIZES)

fs.mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
for (const size of ONLY) {
  const ctx = await browser.newContext({ viewport: SIZES[size], deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/login`)
  await page.fill('input[type="text"]', process.env.SMOKE_USER ?? '')
  await page.fill('input[type="password"]', process.env.SMOKE_PASSWORD ?? '')
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 }), page.keyboard.press('Enter')])
  for (const theme of THEMES) for (const mode of MODES) {
    await page.evaluate(([t, m]) => { localStorage.setItem('cmd-preset', t); localStorage.setItem('theme', m) }, [theme, mode])
    for (const p of PAGES) {
      await page.goto(`${BASE}${p}`, { waitUntil: 'load' }).catch(() => {}) // not networkidle: the live data stream never goes idle
      await page.waitForTimeout(1500)
      const name = `${theme}-${mode}-${size}-${p.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'dashboard'}.png`
      await page.screenshot({ path: `${OUT}/${name}`, fullPage: false })
      console.log(name)
    }
  }
  await ctx.close()
}
await browser.close()
