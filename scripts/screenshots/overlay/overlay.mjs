// Draws a template's layout boxes over its Visio reference (front and rear) so they can be compared by eye.
// docker run --rm -v /opt/command-center:/c -v <out>:/out mcr.microsoft.com/playwright:v1.56.1-noble \
//   sh -c "cd /c/scripts/screenshots && node overlay/overlay.mjs <id> [<id>…]"   → /out/<id>__front.png, __rear.png
import { chromium } from 'playwright'
import fs from 'node:fs'
const ids = process.argv.slice(2)
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1400, height: 800 } })).newPage()
const COL = { bays: '#3b82f6', psu: '#ef4444', nic: '#22c55e', sfp: '#16a34a', usb: '#06b6d4', slot: '#a855f7', fan: '#f97316', bmc: '#ec4899', vga: '#2563eb', serial: '#14b8a6', io: '#eab308' }
for (const id of ids) {
  const lp = `/c/app/scripts/device-layouts/${id}.json`
  if (!fs.existsSync(lp)) { console.log(id, 'no layout'); continue }
  const L = JSON.parse(fs.readFileSync(lp, 'utf8'))
  for (const side of ['front', 'rear']) {
    const img = `/c/data/visio-ref/${id}__${side}.png`
    const has = fs.existsSync(img)
    const boxes = (L[side] ?? []).map((e, i) => `<div style="position:absolute;left:${e.x}%;top:${e.y}%;width:${e.w}%;height:${e.h}%;border:2px solid ${COL[e.type] ?? '#64748b'};background:${COL[e.type] ?? '#64748b'}22;font:11px monospace;color:#000;overflow:visible"><span style="background:#fffd;padding:0 2px">${i}:${e.type}${e.label ? ' ' + e.label : ''}${e.orientation ? ' ↕' : ''}${e.variant ? ' [' + e.variant + ']' : ''}</span></div>`).join('')
    // a tower or a desktop box is drawn in its own proportions, like the app does
    const ar = (side === 'rear' ? L.aspectRear : undefined) ?? L.aspect
    const W = ar ? Math.min(1380, Math.round(360 * ar)) : 1380
    const H = ar ? Math.round(W / ar) : null
    const html = `<html><body style="margin:0;background:#fff"><div style="position:relative;width:${W}px;${has ? '' : `height:${H ?? 300}px;border:1px solid #999`}">${has ? `<img src="data:image/png;base64,${fs.readFileSync(img).toString('base64')}" style="width:100%;display:block;opacity:.75">` : ''}${boxes}</div></body></html>`
    await p.setContent(html); await p.waitForTimeout(150)
    await p.locator('body > div').screenshot({ path: `/out/${id}__${side}.png` })
  }
  console.log(id)
}
await b.close()
