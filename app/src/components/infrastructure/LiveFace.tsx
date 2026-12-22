'use client'
// A rack device on /infrastructure drawn from its template layout (the same drawing as the rack and the template
// gallery) with the live state on top (liveState.tsx builds it from the hardware snapshot). The wrapper carries
// `data-dev` so CableLayer can find the device's ports. sampleState makes a believable state for the preview page.
import type { ReactNode } from 'react'
import { RackEar, type FaceState, type Health } from '@/components/hw/Face'
import RackPanel, { frameAspect, frameWidth, TOWER_SCALE } from '@/components/hw/RackPanel'
import { faceLayout, frameOf } from '@/lib/face/auto'
import type { DeviceTemplate } from '@/lib/devices'
import { across } from '@/lib/registry/rackSpace'
import { CHASSIS, ROLE_COLOR, DevHeader } from './HardwareRackParts'
import type { FaceElement } from '@/lib/face/types'
import { supplyOf } from '@/lib/face/supplies'

/** can this template be drawn by LiveFace (it has a face for that side) */
export function hasFace(tpl: DeviceTemplate | undefined, side: 'front' | 'rear'): boolean {
  const l = tpl ? faceLayout(tpl) : null
  return !!l && l[side].length > 0
}

/** a plausible state for the preview: most bays full and healthy, one rebuilding, one failed, last ones empty */
export function sampleState(elements: FaceElement[]): FaceState {
  const bays: FaceState['bays'] = {}, ports: FaceState['ports'] = {}, parts: FaceState['parts'] = {}, codes: FaceState['codes'] = {}
  const roles = ['raidz', 'raidz', 'raidz', 'special', 'system'] as const
  const supplies = supplyOf(elements)
  for (const e of elements) {
    const first = e.first ?? (e.type === 'bays' ? 0 : 1)
    const n = e.count ?? 1
    if (e.type === 'bays') for (let i = 0; i < n; i++) {
      const k = first + i
      const h: Health = i >= n - Math.max(1, Math.floor(n / 6)) ? 'empty' : i === 5 ? 'bad' : 'ok'
      bays[k] = { h, color: h === 'empty' ? undefined : ROLE_COLOR[roles[i % roles.length]], activity: i % 2 ? 3 : 0, rebuild: i === 2 ? 40 : null }
    }
    if (e.type === 'nic' || e.type === 'sfp') for (let i = 0; i < n; i++) {
      const k = first + i
      ports[`${e.type}:${k}`] = k % 4 === 0 ? { up: false, lost: true } : k % 3 === 0 ? { up: false } : { up: true, warn: k % 5 === 0, activity: 4000 }
    }
    if (e.type === 'io' && e.label) {
      for (const p of e.names ?? []) ports[`${e.label}:${p}`] = !/^(2|p2|dp-2|out)$/i.test(p)
      codes[e.label] = null
    }
    const psu = e.type === 'psu' ? e.label : supplies.get(e)
    if (psu) parts[psu] = { h: psu.endsWith('2') ? 'warn' : 'ok', value: psu.endsWith('2') ? '—' : '180 W' }
    if (e.type === 'fan' && e.label) parts[e.label] = { h: 'ok', rpm: 6900, value: '6 900' }
  }
  return { bays, ports, parts, codes, lcd: { left: '196 W', right: '21 °C' } }
}

interface Drawn {
  tpl: DeviceTemplate; state: FaceState | null; name: string; devKey?: string; lead?: ReactNode; href?: string; chips?: ReactNode
}

/** Boxes narrower than the rack (home routers, mini-PCs) on their shelf: a tray screwed to the posts, every box on it as
 *  big as it really is and where Inventory put it. `mm` — its left side, in millimetres from the left post as seen from
 *  the front. */
export function ShelfFace({ side, items }: { side: 'front' | 'rear'; items: (Drawn & { mm: number })[] }) {
  const units = Math.max(1, ...items.map((x) => x.tpl.units))
  const height = 44.45 * units
  return (
    <div>
      {items.map((x) => <DevHeader key={x.devKey ?? x.name} name={x.name} lead={x.lead} href={x.href} sub={`${x.tpl.vendor} ${x.tpl.model}`}>{x.chips}</DevHeader>)}
      <div className="flex items-stretch" style={{ aspectRatio: `482.6 / ${height + TRAY_MM}` }}>
        <RackEar />
        <div className="relative flex-1 min-w-0">
          {items.map((x) => {
            const frame = frameOf(x.tpl, side), pos = across({ templateId: x.tpl.id, rackMm: x.mm }, side)
            return (
              <div key={x.devKey ?? x.name} data-dev={x.devKey} className="absolute flex justify-center" style={{ ...pos, bottom: `${(TRAY_MM / (height + TRAY_MM)) * 100}%`, height: `${(Math.min(height, frame.heightMm) / (height + TRAY_MM)) * 100}%` }}>
                <div data-chassis className="h-full max-w-full" style={{ aspectRatio: frameAspect(frame) }}><RackPanel frame={frame} elements={faceLayout(x.tpl)?.[side] ?? []} state={x.state} model={`${x.tpl.vendor} ${x.tpl.model}`} className={`${CHASSIS} h-full`} /></div>
              </div>
            )
          })}
          {/* the floor of the shelf, its lip towards the viewer */}
          <div aria-hidden className="absolute inset-x-0 bottom-0 rounded-b-[3px] border border-hw-border bg-linear-to-b from-hw-edge to-hw-ear-bottom shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]" style={{ height: `${(TRAY_MM / (height + TRAY_MM)) * 100}%` }} />
        </div>
        <RackEar />
      </div>
    </div>
  )
}

/** how high the lip of a shelf is */
const TRAY_MM = 5

export default function LiveFace({ tpl, side, state, name, devKey, lead, href, chips, below }: Drawn & { side: 'front' | 'rear'; below?: ReactNode }) {
  const layout = faceLayout(tpl)
  const elements = layout?.[side] ?? []
  const frame = frameOf(tpl, side)
  const model = `${tpl.vendor} ${tpl.model}`
  return (
    <div data-dev={devKey}>
      <DevHeader name={name} lead={lead} href={href} sub={`${tpl.vendor} ${tpl.model}`}>{chips}</DevHeader>
      <div data-chassis style={{ aspectRatio: frameAspect(frame), width: `${frameWidth(frame) * (tpl.kind === 'tower' && frame.kind === 'own' ? TOWER_SCALE : 1)}%` }}>
        <RackPanel frame={frame} elements={elements} state={state} model={model} className={`${CHASSIS} h-full`} />
      </div>
      {below}
    </div>
  )
}
