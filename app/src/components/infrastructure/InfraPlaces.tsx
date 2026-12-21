'use client'

// Infrastructure when servers report through agents: the hardware of every place, drawn like the single-site
// diagram — racks with their devices from their templates, ports with a link lit, disks, the cables between
// devices — grouped site → place → rack, each fold remembered in this browser, with a row of places on top to
// jump to one; front and back as on the single-site page. The placement by U is Inventory's rack view.
// Data — /api/registry/places and the registry's devices, interfaces, cables and components.

import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { Building2, CircleHelp, MapPin } from 'lucide-react'
import { Segmented } from '@/components/dashboard/RangeContext'
import { call, listUrl, useJson, type DeviceRow, type InterfaceRow } from '@/components/registry/api'
import { useInventory } from '@/hooks/useInventory'
import { TEMPLATES } from '@/lib/devices'
import type { InfraLocation } from '@/lib/infraLocations'
import type { DrawComponent } from '@/lib/rackDrawing'
import PlaceHardware, { Fold, type CableRow, type HwSide } from './PlaceHardware'
import { createTipStore, RackTooltip, type Hover, type TipStore } from './HardwareRackParts'

const FOLD_KEY = 'infra.folded'
const REFRESH_MS = 60_000

export default function InfraPlaces({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('infrastructure.places')
  const th = useTranslations('infrastructure.hw')
  useInventory()   // registers the site's own templates, so a device drawn from one of them has its face
  const places = useJson<InfraLocation[]>('/api/registry/places')
  const devs = useJson<DeviceRow[]>(listUrl('device'))
  const ifaces = useJson<InterfaceRow[]>(listUrl('interface'))
  const cables = useJson<CableRow[]>(listUrl('cable'))
  const comps = useJson<DrawComponent[]>(listUrl('component'))
  // what the agents see changes on its own: links come and go, disks fail
  useEffect(() => { const id = setInterval(() => places.reload(), REFRESH_MS); return () => clearInterval(id) }, [places.reload]) // eslint-disable-line react-hooks/exhaustive-deps

  const [side, setSide] = useState<HwSide>('front')
  // a fold is open unless it was closed here; the set holds what differs from its default
  const [flipped, setFlipped] = useState<Set<string>>(new Set())
  useEffect(() => {
    queueMicrotask(() => {
      try {
        setFlipped(new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as string[]))
      } catch { /* no storage: defaults */ }
    })
  }, [])
  const isOpen = useCallback((key: string, byDefault = true) => flipped.has(key) ? !byDefault : byDefault, [flipped])
  const toggle = useCallback((key: string) => {
    setFlipped((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      try { localStorage.setItem(FOLD_KEY, JSON.stringify([...next])) } catch { /* ignore */ }
      return next
    })
  }, [])

  const [tips] = useState<TipStore>(createTipStore)
  const hover: Hover = useCallback((node: ReactNode) => {
    const place = (e: MouseEvent) => tips.set({ x: e.clientX, y: e.clientY, node })
    return { onMouseEnter: place, onMouseMove: place, onMouseLeave: () => tips.set(null) }
  }, [tips])

  const wiring = useMemo(() => ({ ifaces: ifaces.data ?? [], cables: cables.data ?? [], components: comps.data ?? [] }), [ifaces.data, cables.data, comps.data])

  if (!places.data || !devs.data) return <p className="py-8 text-center text-xs text-text-muted">{places.error ?? devs.error ?? t('loading')}</p>
  const shown = places.data.filter((p) => p.racks.length > 0 || p.machines.length > 0)
  if (shown.length === 0) return <p className="rounded-xl border border-border bg-surface p-4 text-xs text-text-muted">{t('none')}</p>

  // site → its places; the site's own heading only once there is more than one
  const sites = new Map<string, { name: string; places: InfraLocation[] }>()
  for (const p of shown) {
    const k = p.siteId === null ? '' : String(p.siteId)
    const s = sites.get(k) ?? { name: p.siteName ?? t('noSite'), places: [] }
    s.places.push(p)
    sites.set(k, s)
  }
  const manySites = sites.size > 1
  const jump = (p: InfraLocation) => {
    const site = `site:${p.siteId ?? ''}`
    if (!isOpen(site)) toggle(site)
    if (!isOpen(`place:${p.key}`)) toggle(`place:${p.key}`)
    requestAnimationFrame(() => document.getElementById(`place-${p.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const placeView = (p: InfraLocation) => (
    <PlaceHardware key={p.key} l={p} devices={devs.data ?? []} wiring={wiring} side={side} hover={hover}
      isOpen={isOpen} toggle={toggle} />
  )

  return (
    <section className="space-y-4" aria-label={t('title')}>
      <div className="flex flex-wrap items-center gap-2">
        <MapPin size={15} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
        <span className="text-xs text-text-muted">{t('hint')}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Segmented options={[{ value: 'front', label: th('front') }, { value: 'rear', label: th('back') }]} value={side} onChange={(v: HwSide) => setSide(v)} />
        </div>
      </div>

      {/* every place at a glance: a click unfolds it and scrolls to it */}
      {shown.length > 1 && (
        <nav aria-label={t('jump')} className="flex flex-wrap gap-1.5">
          {shown.map((p) => (
            <button key={p.key} type="button" onClick={() => jump(p)}
              className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2 py-1 text-xs text-text-muted hover:text-text-primary hover:border-accent/40">
              {manySites && p.siteName && <span className="text-text-muted/70">{p.siteName} ·</span>}
              <span className="text-text-primary">{p.name || t('noName')}</span>
              <span>{t('summary', { racks: p.racks.length, machines: p.machines.length })}</span>
              {p.machines.some((m) => m.reporting) && <span className="text-accent">●</span>}
            </button>
          ))}
        </nav>
      )}

      <VariantPicks places={shown} canEdit={canEdit} onPicked={() => { places.reload(); devs.reload() }} />

      {[...sites.entries()].map(([k, s]) => manySites ? (
        <div key={k} className="space-y-3">
          <Fold level={1} open={isOpen(`site:${k}`)} onToggle={() => toggle(`site:${k}`)} icon={<Building2 size={14} className="text-text-muted shrink-0" />}
            title={s.name} sub={t('placesN', { n: s.places.length })} />
          {isOpen(`site:${k}`) && <div className="space-y-4 border-l border-border/60 pl-3">{s.places.map(placeView)}</div>}
        </div>
      ) : <div key={k} className="space-y-4">{s.places.map(placeView)}</div>)}

      <RackTooltip store={tips} />
    </section>
  )
}

/**
 * Servers whose model comes in several versions the firmware does not tell apart (a Dell R630 with 8 or with 10
 * bays): drawn with the first version until somebody says which one stands there. An editor picks it here; the
 * choice is the device's template in Inventory, where it can be changed later, and discovery leaves it alone.
 */
function VariantPicks({ places, canEdit, onPicked }: { places: InfraLocation[]; canEdit: boolean; onPicked: () => void }) {
  const t = useTranslations('infrastructure.places')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const open = places.flatMap((p) => p.machines.filter((m) => m.variants && m.variants.length > 1).map((m) => ({ m, place: p.name })))
  if (open.length === 0) return null
  const pick = async (deviceId: string, templateId: string) => {
    setBusy(deviceId); setErr(null)
    const r = await call('PATCH', `/api/registry/device/${deviceId}`, { templateId })
    setBusy(null)
    if (!r.ok) setErr(r.error); else onPicked()
  }
  return (
    <div role="status" className="space-y-2 rounded-xl border border-amber-400/40 bg-amber-400/5 p-3">
      {open.map(({ m, place }) => {
        const deviceId = m.key.startsWith('dev:') ? m.key.slice(4) : null
        return (
          <div key={m.key} className="flex flex-wrap items-center gap-2 text-xs">
            <CircleHelp size={14} className="text-amber-300 shrink-0" />
            <span className="text-text-primary">{t('variantAsk', { name: m.name, model: m.sub || '?', place: place || t('noName') })}</span>
            {deviceId && canEdit ? (m.variants ?? []).map((id) => (
              <button key={id} type="button" disabled={busy !== null} onClick={() => void pick(deviceId, id)}
                className={`rounded-sm border px-2 py-1 transition-colors disabled:opacity-50 ${m.templateId === id ? 'border-accent/50 text-accent' : 'border-border text-text-muted hover:text-text-primary hover:border-accent/40'}`}>
                {TEMPLATES[id] ? TEMPLATES[id].model : id}
              </button>
            )) : (
              <Link href={deviceId ? `/inventory/${deviceId}` : '/inventory'} className="text-text-muted hover:text-accent underline">{t(deviceId ? 'variantInInventory' : 'variantNoDevice')}</Link>
            )}
            <span className="basis-full pl-6 text-[11px] text-text-muted">{t('variantHint')}</span>
          </div>
        )
      })}
      {err && <p role="alert" className="text-xs text-red-400">{err}</p>}
    </div>
  )
}
