'use client'
// A rack device on /infrastructure drawn from its template layout (the same drawing as the rack and the template
// gallery) with the live state on top: bay LEDs and disk-role stripes, port links, supplies and fans.
// faceState* turn the hardware snapshot into that state; sample* make a believable state for the preview page.
import { useTranslations } from 'next-intl'
import Face, { type FaceState, type Health } from '@/components/hw/Face'
import { faceLayout } from '@/lib/face/auto'
import type { DeviceTemplate } from '@/lib/devices'
import type { HwServer, HwShelf, HwSwitch } from '@/lib/collect/collectors/hardware'
import { CHASSIS, ROLE_COLOR } from './HardwareRackParts'
import type { FaceElement } from '@/lib/face/types'

/** can this template be drawn by LiveFace (it has a face for that side) */
export function hasFace(tpl: DeviceTemplate | undefined, side: 'front' | 'rear'): boolean {
  const l = tpl ? faceLayout(tpl) : null
  return !!l && l[side].length > 0
}

const roleColor = (role: string | undefined) => (role ? ROLE_COLOR[role as keyof typeof ROLE_COLOR] : undefined)

export function faceStateServer(srv: HwServer): FaceState {
  const bays: FaceState['bays'] = {}
  for (const b of srv.bays) {
    const d = b.disk
    bays[b.bay] = d
      ? { h: !d.smartOk || /fail|offline/i.test(d.raidState ?? '') ? 'bad' : d.rebuildPct !== null || /rebuild/i.test(d.raidState ?? '') ? 'warn' : 'ok', color: roleColor(d.role), title: `${b.bay}: ${d.model} ${d.serial}`.trim() }
      : { h: 'empty', title: `${b.bay}` }
  }
  const ports: FaceState['ports'] = {}
  srv.nics.forEach((n, i) => { ports[`nic:${i + 1}`] = n.up })
  const parts: FaceState['parts'] = {}
  srv.psus.forEach((p) => { parts[`PSU ${p.n}`] = { h: p.watts > 0 || p.volts > 0 ? 'ok' : 'bad', title: `PSU ${p.n}: ${p.watts} W` } })
  return { bays, ports, parts }
}

export function faceStateShelf(sh: HwShelf): FaceState {
  const bays: FaceState['bays'] = {}
  for (const b of sh.bays) {
    const d = b.disk
    bays[b.bay] = d ? { h: d.smartOk && d.sesOk ? 'ok' : 'bad', color: roleColor(d.role), title: `${b.bay}: ${d.model}` } : { h: 'empty', title: `${b.bay}` }
  }
  const parts: FaceState['parts'] = {}
  sh.psus.forEach((p) => { parts[`PSU ${p.psu}`] = { h: p.ok ? 'ok' : 'bad' } })
  return { bays, parts }
}

export function faceStateSwitch(sw: HwSwitch): FaceState {
  const ports: FaceState['ports'] = {}
  for (const p of sw.ports) { ports[`nic:${p.port}`] = p.up; ports[`sfp:${p.port}`] = p.up }
  return { ports }
}

/** a plausible state for the preview: most bays full and healthy, one rebuilding, one failed, last ones empty */
export function sampleState(elements: FaceElement[]): FaceState {
  const bays: FaceState['bays'] = {}, ports: FaceState['ports'] = {}, parts: FaceState['parts'] = {}
  const roles = ['raidz', 'raidz', 'raidz', 'special', 'system'] as const
  for (const e of elements) {
    const first = e.first ?? (e.type === 'bays' ? 0 : 1)
    const n = e.count ?? 1
    if (e.type === 'bays') for (let i = 0; i < n; i++) {
      const k = first + i
      const h: Health = i >= n - Math.max(1, Math.floor(n / 6)) ? 'empty' : i === 2 ? 'warn' : i === 5 ? 'bad' : 'ok'
      bays[k] = { h, color: h === 'empty' ? undefined : ROLE_COLOR[roles[i % roles.length]], title: `${k}` }
    }
    if (e.type === 'nic' || e.type === 'sfp') for (let i = 0; i < n; i++) ports[`${e.type}:${first + i}`] = (first + i) % 3 !== 0
    if (e.type === 'io') for (const p of e.names ?? []) ports[`${e.label}:${p}`] = p !== 'OUT'
    if (e.type === 'psu' && e.label) parts[e.label] = { h: e.label.endsWith('2') ? 'warn' : 'ok' }
  }
  return { bays, ports, parts }
}

export default function LiveFace({ tpl, side, state, name }: { tpl: DeviceTemplate; side: 'front' | 'rear'; state: FaceState | null; name: string }) {
  const t = useTranslations('infrastructure.hw')
  const layout = faceLayout(tpl)
  const elements = layout?.[side] ?? []
  const units = Math.max(1, tpl.units)
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3 px-1 text-xs">
        <span className="text-text-primary">{name}</span>
        <span className="text-text-muted">{tpl.vendor} {tpl.model} · {side === 'front' ? t('front') : t('back')}</span>
      </div>
      <div className={`${CHASSIS} flex items-stretch`} style={{ aspectRatio: `482.6 / ${44.45 * units}` }}>
        <span className="w-2.5 shrink-0 self-stretch rounded-[2px] bg-linear-to-b from-hw-edge to-hw-ear-bottom border border-hw-border" />
        <div className="relative flex-1 min-w-0"><Face elements={elements} units={units} state={state} /></div>
        <span className="w-2.5 shrink-0 self-stretch rounded-[2px] bg-linear-to-b from-hw-edge to-hw-ear-bottom border border-hw-border" />
      </div>
    </div>
  )
}
