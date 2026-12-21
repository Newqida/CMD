'use client'

// Infrastructure when servers report through agents: the hardware of every place, drawn like the single-site
// diagram — racks with their devices from their templates, ports with a link lit, disks, the cables between
// devices — grouped site → place → rack, each fold remembered in this browser, with a row of places on top to
// jump to one. "Detailed" draws the panels, "Scheme" the placement by U (editors drag devices there); front and
// back as on the single-site page. Data — /api/registry/places and the registry's devices, interfaces, cables
// and components.

import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Building2, MapPin } from 'lucide-react'
import { Segmented } from '@/components/dashboard/RangeContext'
import { listUrl, useJson, type DeviceRow, type InterfaceRow } from '@/components/registry/api'
import { useInventory } from '@/hooks/useInventory'
import type { InfraLocation } from '@/lib/infraLocations'
import type { DrawComponent } from '@/lib/rackDrawing'
import PlaceHardware, { Fold, type CableRow, type HwSide, type HwStyle } from './PlaceHardware'
import { createTipStore, RackTooltip, type Hover, type TipStore } from './HardwareRackParts'

const FOLD_KEY = 'infra.folded'
const STYLE_KEY = 'hw-style'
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
  const reload = useCallback(() => { places.reload(); devs.reload(); ifaces.reload(); cables.reload(); comps.reload() },
    [places.reload, devs.reload, ifaces.reload, cables.reload, comps.reload]) // eslint-disable-line react-hooks/exhaustive-deps
  // what the agents see changes on its own: links come and go, disks fail
  useEffect(() => { const id = setInterval(() => places.reload(), REFRESH_MS); return () => clearInterval(id) }, [places.reload]) // eslint-disable-line react-hooks/exhaustive-deps

  const [style, setStyleState] = useState<HwStyle>('detail')
  const [side, setSide] = useState<HwSide>('front')
  // a fold is open unless it was closed here; the set holds what differs from its default
  const [flipped, setFlipped] = useState<Set<string>>(new Set())
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const s = localStorage.getItem(STYLE_KEY)
        if (s === 'detail' || s === 'scheme') setStyleState(s)
        setFlipped(new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as string[]))
      } catch { /* no storage: defaults */ }
    })
  }, [])
  const setStyle = (v: HwStyle) => { setStyleState(v); try { localStorage.setItem(STYLE_KEY, v) } catch { /* private window */ } }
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
    <PlaceHardware key={p.key} l={p} devices={devs.data ?? []} wiring={wiring} style={style} side={side} hover={hover}
      canEdit={canEdit} onChanged={reload} isOpen={isOpen} toggle={toggle} />
  )

  return (
    <section className="space-y-4" aria-label={t('title')}>
      <div className="flex flex-wrap items-center gap-2">
        <MapPin size={15} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
        <span className="text-xs text-text-muted">{t('hint')}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Segmented options={[{ value: 'detail', label: th('styleDetail') }, { value: 'scheme', label: th('styleScheme') }]} value={style} onChange={(v: HwStyle) => setStyle(v)} />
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
