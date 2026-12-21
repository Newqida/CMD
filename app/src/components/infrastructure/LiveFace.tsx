'use client'
// A rack device on /infrastructure drawn from its template layout (the same drawing as the rack and the template
// gallery) with the live state on top (liveState.tsx builds it from the hardware snapshot). The wrapper carries
// `data-dev` so CableLayer can find the device's ports. sampleState makes a believable state for the preview page.
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import Face, { RackEar, type FaceState, type Health } from '@/components/hw/Face'
import { faceAspect, faceLayout, standaloneSize } from '@/lib/face/auto'
import { quartersOf, type DeviceTemplate } from '@/lib/devices'
import { CHASSIS, ROLE_COLOR, DevHeader } from './HardwareRackParts'
import type { FaceElement } from '@/lib/face/types'

/** can this template be drawn by LiveFace (it has a face for that side) */
export function hasFace(tpl: DeviceTemplate | undefined, side: 'front' | 'rear'): boolean {
  const l = tpl ? faceLayout(tpl) : null
  return !!l && l[side].length > 0
}

/** a plausible state for the preview: most bays full and healthy, one rebuilding, one failed, last ones empty */
export function sampleState(elements: FaceElement[]): FaceState {
  const bays: FaceState['bays'] = {}, ports: FaceState['ports'] = {}, parts: FaceState['parts'] = {}, codes: FaceState['codes'] = {}
  const roles = ['raidz', 'raidz', 'raidz', 'special', 'system'] as const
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
    if (e.type === 'psu' && e.label) parts[e.label] = { h: e.label.endsWith('2') ? 'warn' : 'ok', value: e.label.endsWith('2') ? '—' : '180 W' }
    if (e.type === 'fan' && e.label) parts[e.label] = { h: 'ok', rpm: 6900, value: '6 900' }
  }
  return { bays, ports, parts, codes, lcd: { left: '196 W', right: '21 °C' } }
}

export default function LiveFace({ tpl, side, state, name, devKey, lead, href, chips, below, slot = 0 }: {
  tpl: DeviceTemplate; side: 'front' | 'rear'; state: FaceState | null; name: string; devKey?: string; lead?: ReactNode; href?: string; chips?: ReactNode; below?: ReactNode
  /** a box narrower than the rack (template `width`): the quarter of the shelf it starts at, from the left as seen from the front */
  slot?: number
}) {
  const t = useTranslations('infrastructure.hw')
  const layout = faceLayout(tpl)
  const elements = layout?.[side] ?? []
  const units = Math.max(1, tpl.units)
  const standalone = faceAspect(tpl, side)
  const q = tpl.width && tpl.width > 0 && tpl.width < 1 ? quartersOf(tpl.id) : 4
  // from the front the box starts at its slot; from the rear the same box sits mirrored
  const first = Math.max(0, Math.min(4 - q, slot))
  const left = side === 'front' ? first : 4 - first - q
  return (
    <div data-dev={devKey}>
      <DevHeader name={name} lead={lead} href={href} sub={`${tpl.vendor} ${tpl.model} · ${side === 'front' ? t('front') : t('back')}`}>{chips}</DevHeader>
      {standalone ? (
        // a desktop box or a tower: its own shape, no rack ears
        <div data-chassis className={`${CHASSIS} relative`} style={{ aspectRatio: `${standalone}`, width: `${Math.min(100, standalone * 9)}%` }}>
          <Face elements={elements} {...standaloneSize(tpl, standalone)} state={state} model={`${tpl.vendor} ${tpl.model}`} />
        </div>
      ) : q < 4 ? (
        // a part-width box on a shelf: the shelf as wide as the rack, the box only as wide as it really is
        <div className="flex items-stretch rounded-md border border-dashed border-hw-border/60" style={{ aspectRatio: `482.6 / ${44.45 * units}` }}>
          <RackEar />
          <div className="relative flex-1 min-w-0">
            <div data-chassis className={`${CHASSIS} absolute inset-y-0`} style={{ left: `${left * 25}%`, width: `${q * 25}%` }}>
              <Face elements={elements} units={units} panelMm={(482.6 * q) / 4} state={state} model={`${tpl.vendor} ${tpl.model}`} />
            </div>
          </div>
          <RackEar />
        </div>
      ) : (
        <div data-chassis className={`${CHASSIS} flex items-stretch`} style={{ aspectRatio: `482.6 / ${44.45 * units}` }}>
          <RackEar />
          <div className="relative flex-1 min-w-0"><Face elements={elements} units={units} state={state} model={`${tpl.vendor} ${tpl.model}`} /></div>
          <RackEar />
        </div>
      )}
      {below}
    </div>
  )
}
