// Finds what makes pages wider than a phone screen: for each page, the document width and the widest
// elements that stick out past the viewport (deepest first). Usage: BASE=… PAGES="/a /b" node overflow.mjs
import { chromium } from 'playwright'
const BASE = process.env.BASE ?? 'http://127.0.0.1:28808'
const PAGES = (process.env.PAGES ?? '/').split(/\s+/).filter(Boolean)
const browser = await chromium.launch()
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })).newPage()
await page.goto(`${BASE}/login`)
await page.fill('input[type="text"]', process.env.SMOKE_USER ?? '')
await page.fill('input[type="password"]', process.env.SMOKE_PASSWORD ?? '')
await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 }), page.keyboard.press('Enter')])
for (const p of PAGES) {
  await page.goto(`${BASE}${p}`, { waitUntil: 'load' }); await page.waitForTimeout(2500)
  const r = await page.evaluate(() => {
    const W = window.innerWidth, out = []
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect()
      if (b.right > W + 2 && b.width > 0) {
        // skip if inside a horizontal scroller (that is fine)
        let s = el.parentElement, scrolled = false
        while (s) { const cs = getComputedStyle(s); if (/(auto|scroll|hidden)/.test(cs.overflowX) && s.getBoundingClientRect().right <= W + 2) { scrolled = true; break } s = s.parentElement }
        if (!scrolled) out.push({ tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 90), w: Math.round(b.width), right: Math.round(b.right), kids: el.children.length })
      }
    }
    // keep the outermost offenders whose children don't all offend: report leaves-ish (few)
    return { doc: document.documentElement.scrollWidth, items: out.sort((a, b) => a.w - b.w).slice(0, 6) }
  })
  console.log(`\n${p} doc=${r.doc}`); for (const i of r.items) console.log(`  ${i.tag} w=${i.w} r=${i.right} .${i.cls}`)
}
await browser.close()
