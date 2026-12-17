'use client'

// Inventory: the place picked in the tree, drawn — each rack with what stands in it, and under each rack (or on
// the shared floor) what is in no rack: PCs, towers, laptops. Registry devices and the machines agents report
// from that place are drawn alike; data — GET /api/registry/places (lib/infraLocations.ts).

import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { MapPin, X, Server as ServerIcon, ExternalLink, Plus, Loader2 } from 'lucide-react'
import DeviceFace, { TowerFace, U_PX } from '@/components/registry/DeviceFace'
import RackElevation, { type RackDevice } from '@/components/registry/RackElevation'
import { call, type DeviceRow } from '@/components/registry/api'
import { TEMPLATES } from '@/lib/devices'
import type { InfraLocation, InfraMachine, InfraRack } from '@/lib/infraLocations'

const unitsOf = (m: InfraMachine) => (m.templateId && TEMPLATES[m.templateId]?.units) || 1

/** The picked place. A registry location with racks: every rack as on its own page — front and rear, devices
 *  moved by dragging, what has no U beside it — with the machines agents report from here on that platform.
 *  A place with no rack: everything stands on the floor — towers and PCs as towers, laptops as laptops. */
export default function LocationPanel({ l, devices, canEdit, onChanged, onClose }: {
  l: InfraLocation; devices: DeviceRow[]; canEdit: boolean; onChanged: () => void; onClose?: () => void
}) {
  const hrefs = new Map(l.machines.filter((m) => m.key.startsWith('dev:')).map((m) => [Number(m.key.slice(4)), m.href]))
  const t = useTranslations('registry.place')
  const locId = l.key.startsWith('loc:') ? Number(l.key.slice(4)) : null
  const fromAgents = l.machines.filter((m) => m.key.startsWith('agent:'))
  const reporting = l.machines.filter((m) => m.reporting).length
  const forRack = (r: InfraRack): RackDevice[] => devices
    .filter((d) => d.rackId === r.id || (d.rackId === null && d.locationId === locId && d.status !== 'decommissioned'))
    .map(({ id, name, role, templateId, positionU, rackSlot, face, rackId }) => ({ id, name, role, templateId, positionU, rackSlot: rackSlot ?? null, face, rackId }))

  return (
    <section className="rounded-xl border border-border bg-surface min-w-0 overflow-hidden" aria-label={l.name || t('noName')}>
      <header className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-border bg-linear-to-r from-accent/10 to-transparent">
        <span className="w-8 h-8 rounded-lg bg-accent/15 text-accent flex items-center justify-center shrink-0"><MapPin size={16} /></span>
        <div className="min-w-0">
          <h2 className="text-sm text-text-primary font-medium truncate">{l.name || t('noName')}</h2>
          <p className="text-xs text-text-muted">{t('summary', { racks: l.racks.length, machines: l.machines.length })}
            {reporting > 0 && <> · <span className="text-accent">● {t('reporting', { n: reporting })}</span></>}</p>
        </div>
        {canEdit && l.racks.length > 0 && <span className="ml-auto"><AddRack l={l} onDone={onChanged} compact /></span>}
        {onClose && <button type="button" onClick={onClose} className={`${canEdit && l.racks.length > 0 ? '' : 'ml-auto'} p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-hover/5`} aria-label={t('close')}><X size={15} /></button>}
      </header>

      <div className="p-4 space-y-6 overflow-x-auto">
        {l.racks.map((r, i) => (
          <div key={r.id} className="space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <ServerIcon size={13} className="text-text-muted" />
              <span className="text-text-primary font-medium">{r.name}</span>
              <span className="text-text-muted">{r.heightU}U</span>
              <Link href={`/inventory/rack/${r.id}`} className="ml-auto inline-flex items-center gap-1 text-text-muted hover:text-accent">{t('openRack')}<ExternalLink size={11} /></Link>
            </div>
            <RackElevation rack={r} devices={forRack(r)} canEdit={canEdit} onChanged={onChanged} hrefOf={(id) => hrefs.get(id) ?? `/inventory/${id}`}
              extra={i === 0 && fromAgents.length > 0 ? <Floor machines={fromAgents} /> : undefined} />
          </div>
        ))}
        {l.racks.length === 0 && (
          <div className="space-y-3">
            <p className="text-xs text-text-muted max-w-md">{t('noRacks')}</p>
            {canEdit && <AddRack l={l} onDone={onChanged} />}
            <div className="rounded-lg border border-dashed border-border p-4"><Floor machines={l.machines} /></div>
          </div>
        )}
      </div>
    </section>
  )
}

const slugOf = (v: string) => v.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'place'

/**
 * A rack for this place, in one go. A place only servers name (no registry location yet) gets its location
 * first, and the registry devices standing there are moved into it — so they stand beside the new rack and
 * can be dragged into it at once.
 */
function AddRack({ l, onDone, compact }: { l: InfraLocation; onDone: () => void; compact?: boolean }) {
  const t = useTranslations('registry.place')
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('Rack 1')
  const [height, setHeight] = useState('42')   // text while typing: the field may be empty for a moment
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const units = Number(height)
  const unitsOk = Number.isInteger(units) && units >= 1 && units <= 48
  const save = async () => {
    if (!unitsOk) { setErr(t('rackHeightBad')); return }
    setBusy(true); setErr(null)
    try {
      let locId = l.key.startsWith('loc:') ? Number(l.key.slice(4)) : null
      if (locId === null) {
        const place = l.name.trim() || t('noName')
        const made = await call<{ id: number }>('POST', '/api/registry/location', { name: place, slug: `${slugOf(place)}-${Date.now().toString(36).slice(-4)}`, kind: 'city' })
        if (!made.ok) { setErr(made.error); return }
        locId = made.data.id
        for (const m of l.machines.filter((x) => x.key.startsWith('dev:'))) {
          const moved = await call('PATCH', `/api/registry/device/${m.key.slice(4)}`, { locationId: locId })
          if (!moved.ok) { setErr(moved.error); return }
        }
      }
      const rack = await call('POST', '/api/registry/rack', { name: name.trim() || 'Rack 1', locationId: locId, heightU: units })
      if (!rack.ok) { setErr(rack.error); return }
      setOpen(false); onDone()
    } finally { setBusy(false) }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm'}`}>
        <Plus size={14} />{t('addRack')}
      </button>
    )
  }
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-background/40 p-3">
      <label className="text-xs text-text-muted">{t('rackName')}
        <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 block w-40 rounded-sm border border-border bg-background px-2 py-1 text-sm text-text-primary" />
      </label>
      <label className="text-xs text-text-muted">{t('rackHeight')}
        <input type="text" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value.replace(/\D/g, '').slice(0, 2))}
          aria-invalid={!unitsOk}
          className={`mt-1 block w-20 rounded-sm border bg-background px-2 py-1 text-sm text-text-primary ${unitsOk ? 'border-border' : 'border-red-400/70'}`} />
      </label>
      <button type="button" disabled={busy} onClick={() => void save()} className="inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 text-sm text-accent hover:bg-accent/20 disabled:opacity-50">
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}{t('create')}
      </button>
      <button type="button" onClick={() => setOpen(false)} className="px-2 py-1.5 text-sm text-text-muted hover:text-text-primary">{t('cancel')}</button>
      {l.key.startsWith('agent:') && <p className="basis-full text-xs text-text-muted">{t('makesPlace', { name: l.name || t('noName') })}</p>}
      {err && <p role="alert" className="basis-full text-xs text-red-400">{err}</p>}
    </div>
  )
}

/** What stands on the floor or a desk: towers and PCs as towers, laptops as laptops. */
function Floor({ machines }: { machines: InfraMachine[] }) {
  if (machines.length === 0) return null
  return (
    <div>
      <ul className="flex flex-wrap gap-3 items-end">
        {machines.map((m) => (
          <li key={m.key}>
            <Link href={m.href} className="block hover:opacity-90" title={m.name}>
              {m.role === 'laptop' ? <LaptopFace name={m.name} sub={m.sub} reporting={m.reporting} />
                : m.templateId && TEMPLATES[m.templateId] && TEMPLATES[m.templateId].kind !== 'tower'
                  ? <div className="w-[220px]" style={{ height: unitsOf(m) * U_PX }}><DeviceFace templateId={m.templateId} role={m.role} side="front" name={m.name} sub={m.sub} /></div>
                  : <TowerFace name={m.name} sub={m.sub} templateId={m.templateId} />}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

function LaptopFace({ name, sub, reporting }: { name: string; sub: string; reporting: boolean }) {
  return (
    <div className="w-[120px] flex flex-col items-center gap-1">
      <div className="w-[104px] h-[66px] rounded-t-md border border-white/15 bg-linear-to-b from-hw-edge to-hw-ear-bottom p-1.5">
        <div className="h-full rounded-xs bg-black/60 border border-white/10 flex items-center justify-center">
          <span className={`w-1.5 h-1.5 rounded-full ${reporting ? 'bg-accent' : 'bg-text-muted'}`} />
        </div>
      </div>
      <div className="w-[120px] h-[7px] rounded-b-md bg-hw-edge border border-white/15 border-t-0" />
      <span className="text-[10px] text-text-primary text-center leading-tight line-clamp-2">{name}</span>
      {sub && <span className="text-[9px] text-text-muted text-center line-clamp-1">{sub}</span>}
    </div>
  )
}
