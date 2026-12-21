'use client'

// The first screen of a hub: a map of what reports to it. Locations are areas, the servers of a location are
// the cards inside it, and a card opens that server's own dashboard. The whole map zooms and drags, because a
// site with twenty servers in four cities does not fit a screen and nobody wants to scroll a grid to compare
// two of them.
//
// Deliberately not a geographic map: a location here is "where the iron stands" as the site calls it, which is
// a rack room or an office as often as a city, and a world map would put three of them on the same pixel.

import Link from 'next/link'
import { useCallback, useRef, useState, type WheelEvent, type PointerEvent } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { Boxes, MapPin, Building2, Server as ServerIcon, ZoomIn, ZoomOut, Maximize2, CloudOff } from 'lucide-react'
import { usePolling } from '@/lib/usePolling'
import type { InsideAgent, ServerSite, ServerSummary } from '@/lib/agentServers'
import SiteSwitcher, { siteKey, type SiteChoice } from './SiteSwitcher'
import SiteSummary from './SiteSummary'

/** An empty site: what the machine CMD runs on gets when nothing else reports from there. */
const NO_SERVERS = { servers: 0, reporting: 0, quiet: 0, revoked: 0, collected: 0, lastSeenAt: null, unreachable: false }

const MIN_SCALE = 0.4
const MAX_SCALE = 2.4
const STEP = 0.2

function bytes(b: number | null): string {
  if (b === null || !Number.isFinite(b)) return '—'
  const u = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0, v = b
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`
}

function uptime(sec: number | null, t: (k: string, v?: Record<string, string | number>) => string): string {
  if (sec === null || !Number.isFinite(sec)) return '—'
  const d = Math.floor(sec / 86400)
  return d >= 1 ? t('days', { n: d }) : t('hours', { n: Math.max(1, Math.floor(sec / 3600)) })
}

function Bar({ value }: { value: number | null }) {
  const v = value === null ? 0 : Math.min(100, Math.max(0, value))
  const tone = v >= 90 ? 'bg-bad' : v >= 70 ? 'bg-warn' : 'bg-accent'
  return (
    <div className="h-1.5 rounded-full bg-border/60 overflow-hidden">
      <div className={`h-full ${tone}`} style={{ width: `${v}%` }} />
    </div>
  )
}

function ServerCard({ s }: { s: ServerSummary }) {
  const t = useTranslations('servers')
  const memPct = s.memUsed !== null && s.memTotal ? (s.memUsed / s.memTotal) * 100 : null
  const state = s.revoked ? t('revoked') : s.quiet ? t('quiet') : t('reporting')
  const dot = s.revoked ? 'bg-text-muted' : s.quiet ? 'bg-warn' : 'bg-accent'
  return (
    <Link href={`/servers/${s.id}`} draggable={false}
      className="block w-64 bg-surface border border-border rounded-xl p-3 hover:border-accent/60 transition-colors">
      <div className="flex items-center gap-2 mb-2">
        <ServerIcon size={15} className="text-accent shrink-0" />
        <span className="font-medium text-text-primary truncate text-sm">{s.name}</span>
        <span className="ml-auto flex items-center gap-1.5 text-xs text-text-muted shrink-0">
          <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />{state}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <div className="flex justify-between mb-1"><span className="text-text-muted">CPU</span>
            <span className="font-mono text-text-primary">{s.cpu === null ? '—' : `${s.cpu.toFixed(0)}%`}</span></div>
          <Bar value={s.cpu} />
        </div>
        <div>
          <div className="flex justify-between mb-1"><span className="text-text-muted">RAM</span>
            <span className="font-mono text-text-primary">{s.memUsed === null ? '—' : bytes(s.memUsed)}</span></div>
          <Bar value={memPct} />
        </div>
      </div>
      <div className="flex items-center gap-3 mt-2 text-xs text-text-muted">
        <span className="truncate">{s.os ?? '—'}</span>
        <span className="ml-auto shrink-0">{t('up')} {uptime(s.uptimeSec, t)}</span>
      </div>
      <Inside list={s.inside} />
    </Link>
  )
}

/** The CTs and VMs with an agent that run on this machine: a line each, inside the host's card. Inside a link
 *  already, so each one is a button that opens its own page rather than a nested link. */
function Inside({ list }: { list: InsideAgent[] }) {
  const t = useTranslations('servers')
  const router = useRouter()
  if (!list.length) return null
  return (
    <div className="mt-2 pt-2 border-t border-border/60 space-y-1">
      {list.map((g) => (
        <button key={g.id} type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/servers/${g.id}`) }}
          className="w-full flex items-center gap-1.5 text-xs text-text-muted hover:text-accent text-left">
          <Boxes size={12} className="shrink-0" />
          <span className="truncate text-text-primary">{g.name}</span>
          <span className="shrink-0">{[g.virt === 'lxc' ? 'CT' : 'VM', g.vmid].filter(Boolean).join(' ')}{g.collector ? ` · ${t('insideCollector')}` : ''}</span>
          <span className={`ml-auto w-1.5 h-1.5 rounded-full shrink-0 ${g.revoked ? 'bg-text-muted' : g.quiet ? 'bg-warn' : 'bg-accent'}`} />
        </button>
      ))}
    </div>
  )
}

export interface PlatformCard {
  siteId: number | null
  siteName: string | null
  /** what this machine is called on the map */
  name: string
  href: string
}

export default function ServerMap({ initial, platform }: {
  initial: ServerSite[]
  /** the machine CMD itself runs on, when it has a virtualisation platform: it gets a card like any other */
  platform?: PlatformCard | null
}) {
  const t = useTranslations('servers')
  const [sites, setSites] = useState(initial)
  // which site the map shows; null is every site at once, with the summary above it
  const [chosen, setChosen] = useState<SiteChoice>(null)
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null)

  usePolling(async (alive) => {
    const r = await fetch('/api/servers', { cache: 'no-store' })
    if (!r.ok) return
    const data = (await r.json()) as { sites: ServerSite[] }
    if (alive()) setSites(data.sites)
  }, 15000, [])

  const zoom = useCallback((by: number) => setScale((k) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round((k + by) * 100) / 100))), [])
  const fit = useCallback(() => { setScale(1); setPan({ x: 0, y: 0 }) }, [])

  // ctrl+wheel zooms like every other canvas; a plain wheel still scrolls the page
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return
    e.preventDefault()
    zoom(e.deltaY < 0 ? STEP : -STEP)
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('a')) return     // a click on a card is a click, not a drag
    drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    setPan({ x: d.px + (e.clientX - d.x), y: d.py + (e.clientY - d.y) })
  }
  const onPointerUp = () => { drag.current = null }

  // the machine CMD runs on belongs to a site too: when nothing else reports from that site, the site is
  // still drawn, with that one card in it
  const everySite: ServerSite[] = platform && !sites.some((st) => st.siteId === platform.siteId)
    ? [...sites, { siteId: platform.siteId, siteName: platform.siteName, clientName: null, locations: [], health: NO_SERVERS, platformGuests: [] }]
    : sites
  // a site that was chosen and then disappeared (renamed, emptied, no longer visible) falls back to all
  const shown = chosen === null ? everySite : everySite.filter((st) => siteKey(st.siteId) === chosen)
  const narrowed = shown.length > 0 ? shown : everySite
  const total = sites.reduce((n, st) => n + st.locations.reduce((k, l) => k + l.servers.length, 0), 0) + (platform ? 1 : 0)
  if (total === 0) {
    return (
      <div className="bg-surface border border-border rounded-xl p-8 text-center text-sm text-text-muted">
        {t('none')}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {chosen === null && <SiteSummary sites={everySite} onChoose={setChosen} />}

      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-sm font-medium text-text-primary">{t('map.title')}</h2>
        <SiteSwitcher sites={everySite} chosen={chosen} onChoose={setChosen} />
        <span className="text-xs text-text-muted">{t('map.hint')}</span>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => zoom(-STEP)} title={t('map.zoomOut')}
            className="p-1.5 rounded-lg border border-border text-text-muted hover:text-accent hover:border-accent/50"><ZoomOut size={14} /></button>
          <span className="text-xs text-text-muted tabular-nums w-10 text-center">{Math.round(scale * 100)}%</span>
          <button onClick={() => zoom(STEP)} title={t('map.zoomIn')}
            className="p-1.5 rounded-lg border border-border text-text-muted hover:text-accent hover:border-accent/50"><ZoomIn size={14} /></button>
          <button onClick={fit} title={t('map.fit')}
            className="p-1.5 rounded-lg border border-border text-text-muted hover:text-accent hover:border-accent/50"><Maximize2 size={14} /></button>
        </div>
      </div>

      <div
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="relative overflow-hidden rounded-xl border border-border bg-background/40 min-h-[60vh] cursor-grab active:cursor-grabbing touch-none"
      >
        <div className="p-4 origin-top-left transition-transform duration-75"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}>
          <div className="space-y-5">
            {narrowed.map((st) => (
              <div key={st.siteId ?? 'none'} className="space-y-3">
                {/* the site line appears only when there is more than one: a single-site CMD should not be
                    made to look like a hierarchy it does not have */}
                {everySite.length > 1 && (
                  <h2 className="flex items-center gap-2 text-sm font-medium text-text-primary">
                    <Building2 size={15} className="text-accent" />
                    {st.siteName ?? t('noSite')}
                    {st.clientName && <span className="text-xs text-text-muted font-normal">{st.clientName}</span>}
                  </h2>
                )}
                {st.health.unreachable && <SiteDown site={st} />}
                {platform && platform.siteId === st.siteId ? (
                  // the hub on top, in the middle; a line runs from it down to every location that reports to it
                  <div className="flex flex-col items-center">
                    <section className="rounded-xl border border-accent/40 bg-surface/40 p-3">
                      <h3 className="flex items-center gap-2 text-sm font-medium text-text-primary mb-3">
                        <ServerIcon size={14} className="text-accent" />
                        {t('platformHere')}
                      </h3>
                      <PlatformTile card={platform} label={t('platformOpen')} guests={sites.flatMap((x) => x.platformGuests ?? [])} />
                    </section>
                    {st.locations.length > 0 && (
                      <>
                        <div className="w-px h-6 bg-accent/50" />
                        <div className="flex items-start justify-center">
                          {st.locations.map((l, i) => (
                            <div key={l.name ?? ''} className="relative flex flex-col items-center px-2 pt-6">
                              <span aria-hidden className="absolute top-0 h-px bg-accent/50"
                                style={{ left: i === 0 ? '50%' : 0, right: i === st.locations.length - 1 ? '50%' : 0 }} />
                              <span aria-hidden className="absolute top-0 left-1/2 w-px h-6 bg-accent/50" />
                              <LocationBox l={l} />
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-start gap-4">
                    {st.locations.map((l) => <LocationBox key={l.name ?? ''} l={l} />)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/** One location: where some servers stand, with their cards inside. */
function LocationBox({ l }: { l: ServerSite['locations'][number] }) {
  const t = useTranslations('servers')
  return (
    <section className="rounded-xl border border-border/70 bg-surface/40 p-3">
      <h3 className="flex items-center gap-2 text-sm font-medium text-text-primary mb-3">
        <MapPin size={14} className="text-accent" />
        {l.name ?? t('noLocation')}
        <span className="text-xs text-text-muted font-normal">{t('count', { n: l.servers.length })}</span>
      </h3>
      <div className="flex flex-wrap gap-3 max-w-[34rem]">
        {l.servers.map((s) => <ServerCard key={s.id} s={s} />)}
      </div>
    </section>
  )
}

/**
 * A whole site that is not answering: not one of its servers has reported lately. Said once, plainly, with
 * when it was last heard from — instead of the same warning repeated on every card, which tells the reader
 * how many servers there are and nothing about what happened.
 */
function SiteDown({ site }: { site: ServerSite }) {
  const t = useTranslations('servers')
  const last = site.health.lastSeenAt ? new Date(site.health.lastSeenAt).toLocaleString() : null
  return (
    <div className="flex items-start gap-2 rounded-xl border border-bad/50 bg-bad/5 px-3 py-2">
      <CloudOff size={15} className="text-bad mt-0.5 shrink-0" />
      <div className="text-xs">
        <p className="text-text-primary">{t('siteUnreachable', { n: site.health.servers })}</p>
        <p className="text-text-muted mt-0.5">
          {last ? t('siteLastHeard', { when: last }) : t('siteNeverHeard')} · {t('siteUnreachableWhy')}
        </p>
      </div>
    </div>
  )
}

/** The card of the machine CMD itself runs on. It opens the dashboard that machine always had. */
function PlatformTile({ card, label, guests }: { card: PlatformCard; label: string; guests: InsideAgent[] }) {
  return (
    <Link
      href={card.href}
      className="block w-64 rounded-xl border border-border bg-surface p-3 hover:border-accent/60"
    >
      <div className="flex items-center gap-2">
        <ServerIcon size={15} className="text-accent" />
        <span className="text-sm text-text-primary font-medium truncate">{card.name}</span>
      </div>
      <p className="mt-2 text-xs text-text-muted">{label}</p>
      <Inside list={guests} />
    </Link>
  )
}
