// Finds drawn parts that overlap in every template of /inventory/templates (both sides): for each layout element
// (data-el) the union of everything it draws, captions included, is compared with the other elements of the panel.
// Output: JSON lines {id, side, a, b, area} and {id, side, el, out} for parts that leave the panel.
import { chromium } from 'playwright'
import fs from 'node:fs'
const B = process.env.BASE
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
await p.goto(`${B}/login`); await p.fill('input[type="text"]', process.env.SMOKE_USER); await p.fill('input[type="password"]', process.env.SMOKE_PASSWORD)
await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/login')), p.keyboard.press('Enter')])
await p.goto(`${B}/inventory/templates`, { waitUntil: 'load' }); await p.waitForTimeout(2500)
const res = await p.evaluate(() => {
  const out = []
  for (const card of document.querySelectorAll('[id]')) {
    const roots = [...new Set([...card.querySelectorAll(':scope [data-el]')].map(e => e.parentElement))]
    if (!roots.length || card.querySelector('[id] [data-el]') && card.parentElement?.closest('[id]')) continue
    roots.forEach((root, side) => {
      const R = root.getBoundingClientRect()
      if (R.width < 50) return
      // the background of a panel is drawn under its parts on purpose: a plate behind a group, a vent grille,
      // a nameplate, a caption — they are meant to be overlapped and are left out of the comparison
      const BACK = new Set(['tile', 'vent', 'label', 'plate'])
      const els = [...root.children].filter(c => c.hasAttribute('data-el') && !BACK.has(c.getAttribute('data-type') ?? '')).map(w => {
        let u = null
        for (const d of w.querySelectorAll('*')) {
          if (d.hasAttribute('data-cap') || d.closest('[data-cap]')) continue // captions float above a part by design
          const r = d.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue
          if (getComputedStyle(d).visibility === 'hidden') continue
          u = u ? { l: Math.min(u.l, r.left), t: Math.min(u.t, r.top), r: Math.max(u.r, r.right), b: Math.max(u.b, r.bottom) } : { l: r.left, t: r.top, r: r.right, b: r.bottom }
        }
        return { i: +w.getAttribute('data-el'), u }
      }).filter(x => x.u)
      for (const x of els) if (x.u.l < R.left - 2 || x.u.t < R.top - 2 || x.u.r > R.right + 2 || x.u.b > R.bottom + 2) out.push({ id: card.id, side, el: x.i, out: true })
      for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
        const a = els[i].u, c = els[j].u
        const w = Math.min(a.r, c.r) - Math.max(a.l, c.l), h = Math.min(a.b, c.b) - Math.max(a.t, c.t)
        if (w > 1.5 && h > 1.5) out.push({ id: card.id, side, a: els[i].i, b: els[j].i, area: Math.round(w * h) })
      }
    })
  }
  return out
})
fs.writeFileSync('/out/overlaps.json', JSON.stringify(res))
console.log(res.length, 'issues in', new Set(res.map(r => r.id)).size, 'templates')
await b.close()
