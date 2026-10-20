'use client'

// Domain tab — a night Earth that can be turned with the mouse: arcs from the countries the site's visitors come
// from (Cloudflare, last 23 h) to the server (site.json → geo). The biggest countries get a label with their share.
// globe.gl (three.js) is loaded lazily; textures are served by CMD itself (public/globe), so the CSP stays 'self'.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { geoCentroid } from 'd3-geo'
import { feature } from 'topojson-client'
import type { GeometryObject, Topology } from 'topojson-specification'
import type { Feature, FeatureCollection } from 'geojson'
import { Globe as GlobeIcon, Plus, Minus, LocateFixed } from 'lucide-react'
import { countryName } from '@/lib/countryName'
import { usePolling } from '@/lib/usePolling'

interface CountryStat { country: string; requests: number }
interface CountriesResp { configured: boolean; countries?: CountryStat[]; home?: { lat: number; lon: number } | null }
interface Arc { code: string; startLat: number; startLng: number; endLat: number; endLng: number; share: number; top: boolean }
type GlobeApi = Record<string, (...a: unknown[]) => unknown> & { controls: () => { autoRotate: boolean; autoRotateSpeed: number; enableZoom: boolean }; pointOfView: (p?: { lat?: number; lng?: number; altitude?: number }, ms?: number) => { lat: number; lng: number; altitude: number }; _destructor?: () => void }

const ARCS = 14        // countries drawn as arcs
const LABELS = 5       // countries with a share label
const LABEL_GAP = 9    // degrees between two labels, so they do not overlap
const HEIGHT = { desktop: 520, phone: 360 }
const BLUE = '#3b82f6', RED = '#f43f5e'

// world-atlas names that differ from the English region names of Intl.DisplayNames
const ALIAS: Record<string, string> = {
  US: 'United States of America', BA: 'Bosnia and Herz.', CZ: 'Czechia', DO: 'Dominican Rep.', CF: 'Central African Rep.',
  CD: 'Dem. Rep. Congo', CG: 'Congo', SS: 'S. Sudan', KR: 'South Korea', KP: 'North Korea', MK: 'Macedonia',
  CI: "Côte d'Ivoire", GQ: 'Eq. Guinea', SZ: 'eSwatini', TL: 'Timor-Leste', HK: 'China', MO: 'China', TW: 'Taiwan',
}

export default function VisitorGlobe() {
  const t = useTranslations('network.globe')
  const locale = useLocale()
  const box = useRef<HTMLDivElement>(null)
  const globe = useRef<GlobeApi | null>(null)
  const [centroids, setCentroids] = useState<Map<string, [number, number]> | null>(null)
  const [data, setData] = useState<CountriesResp | null>(null)
  const [ready, setReady] = useState(false)

  // country centroids from the bundled world map (name → [lat, lng])
  useEffect(() => {
    import('world-atlas/countries-110m.json').then((mod) => {
      const topo = mod.default as unknown as Topology
      const fc = feature(topo, topo.objects.countries as GeometryObject) as unknown as FeatureCollection
      const m = new Map<string, [number, number]>()
      for (const f of fc.features as Feature[]) {
        const [lng, lat] = geoCentroid(f)
        m.set(String((f.properties as { name?: string } | null)?.name ?? '').toLowerCase(), [lat, lng])
      }
      setCentroids(m)
    })
  }, [])

  usePolling(async (alive) => {
    const r = await fetch('/api/cloudflare/countries')
    if (r.ok && alive()) setData((await r.json()) as CountriesResp)
  }, 60_000, [])

  const countries = useMemo(() => data?.countries ?? [], [data])
  const total = countries.reduce((s, c) => s + c.requests, 0)
  const home = data?.home ?? null

  const arcs = useMemo<Arc[]>(() => {
    if (!centroids || !home || !total) return []
    const en = new Intl.DisplayNames(['en'], { type: 'region' })
    const out: Arc[] = []
    for (const c of countries) {
      if (out.length >= ARCS) break
      const name = (ALIAS[c.country] ?? en.of(c.country) ?? '').toLowerCase()
      const at = centroids.get(name)
      if (!at) continue
      const labelled = out.filter((a) => a.top)
      const top = labelled.length < LABELS && labelled.every((a) => degrees(a.startLat, a.startLng, at[0], at[1]) > LABEL_GAP)
      out.push({ code: c.country, startLat: at[0], startLng: at[1], endLat: home.lat, endLng: home.lon, share: c.requests / total, top })
    }
    return out
  }, [centroids, countries, home, total])

  // create the globe once
  useEffect(() => {
    let disposed = false
    const el = box.current
    if (!el) return
    Promise.all([import('globe.gl'), import('three')]).then(([{ default: Globe }, THREE]) => {
      if (disposed || !el) return
      const g = new (Globe as unknown as new (e: HTMLElement, o?: object) => GlobeApi)(el, { animateIn: true })
      g.globeImageUrl('/globe/earth-night.jpg')
      g.bumpImageUrl('/globe/earth-topology.png')
      g.backgroundColor('rgba(0,0,0,0)')
      g.lights([new THREE.AmbientLight(0xffffff, 1.1)])
      g.showAtmosphere(true); g.atmosphereColor('#3b82f6'); g.atmosphereAltitude(0.18)
      g.width(el.clientWidth); g.height(el.clientHeight)
      const c = g.controls(); c.autoRotate = true; c.autoRotateSpeed = 0.35; c.enableZoom = true
      globe.current = g
      setReady(true)
    })
    const ro = new ResizeObserver(() => { const g = globe.current; if (g && el) { g.width(el.clientWidth); g.height(el.clientHeight) } })
    ro.observe(el)
    return () => { disposed = true; ro.disconnect(); globe.current?._destructor?.(); globe.current = null }
  }, [])

  // data layers
  useEffect(() => {
    const g = globe.current
    if (!g || !ready) return
    const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`
    g.arcsData(arcs.filter((a) => degrees(a.startLat, a.startLng, a.endLat, a.endLng) > 3))
    g.arcColor((a: unknown) => ((a as Arc).top ? [BLUE, RED] : ['rgba(59,130,246,0.35)', 'rgba(244,63,94,0.5)']))
    g.arcStroke((a: unknown) => 0.35 + (a as Arc).share * 2.5)
    g.arcDashLength(0.45); g.arcDashGap(0.15); g.arcDashAnimateTime(2600); g.arcAltitudeAutoScale(0.45)
    const homePoint = home ? [{ lat: home.lat, lng: home.lon }] : []
    g.pointsData([...arcs.map((a) => ({ lat: a.startLat, lng: a.startLng, home: false })), ...homePoint.map((p) => ({ ...p, home: true }))])
    g.pointColor((p: unknown) => ((p as { home: boolean }).home ? RED : BLUE)); g.pointAltitude(0.01); g.pointRadius(0.45)
    g.ringsData([...homePoint, ...arcs.filter((a) => a.top).map((a) => ({ lat: a.startLat, lng: a.startLng }))])
    g.ringColor(() => (x: number) => `rgba(96,165,250,${1 - x})`); g.ringMaxRadius(3); g.ringPropagationSpeed(1.5); g.ringRepeatPeriod(1400)
    g.htmlElementsData(arcs.filter((a) => a.top))
    g.htmlLat((a: unknown) => (a as Arc).startLat); g.htmlLng((a: unknown) => (a as Arc).startLng); g.htmlAltitude(0.06)
    g.htmlElement((a: unknown) => {
      const arc = a as Arc
      const chip = document.createElement('div')
      chip.className = 'globe-chip'
      chip.textContent = `${countryName(arc.code, locale)} · ${pct(arc.share)}` // textContent: no HTML from data
      return chip
    })
    if (home) g.pointOfView({ lat: home.lat - 10, lng: home.lon + 15, altitude: 2.1 }, 1200)
  }, [arcs, home, ready, locale])

  const zoom = (k: number) => { const g = globe.current; if (!g) return; const p = g.pointOfView(); g.pointOfView({ altitude: Math.min(4, Math.max(0.8, p.altitude * k)) }, 400) }
  const recenter = () => { const g = globe.current; if (g && home) g.pointOfView({ lat: home.lat - 10, lng: home.lon + 15, altitude: 2.1 }, 800) }

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-[radial-gradient(ellipse_at_center,#0b1220_0%,#05070b_70%)]">
      <div ref={box} className="w-full" style={{ height: `clamp(${HEIGHT.phone}px, 55vw, ${HEIGHT.desktop}px)` }} aria-label={t('title')} />

      <header className="pointer-events-none absolute left-4 top-4 sm:left-5 sm:top-5">
        <div className="flex items-center gap-1.5 text-xs text-slate-400"><GlobeIcon size={13} /> {t('title')}</div>
        <div className="mt-1 text-3xl font-semibold tabular-nums text-white">{total.toLocaleString(locale)}</div>
        <div className="text-xs text-slate-400">{t('sub', { c: countries.length })}</div>
      </header>

      <div className="absolute right-3 top-3 flex flex-col gap-1.5">
        <GlobeBtn label={t('zoomIn')} onClick={() => zoom(0.8)}><Plus size={14} /></GlobeBtn>
        <GlobeBtn label={t('zoomOut')} onClick={() => zoom(1.25)}><Minus size={14} /></GlobeBtn>
        <GlobeBtn label={t('recenter')} onClick={recenter}><LocateFixed size={14} /></GlobeBtn>
      </div>

      {arcs.length > 0 && (
        <ul className="m-3 sm:m-0 sm:absolute sm:bottom-4 sm:left-4 sm:w-[220px] rounded-xl border border-white/10 bg-black/55 p-3 backdrop-blur-sm space-y-1.5">
          {arcs.slice(0, LABELS).map((a, i) => (
            <li key={a.code} className="flex items-center gap-2 text-xs">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: i === 0 ? RED : BLUE }} />
              <span className="truncate text-slate-200">{countryName(a.code, locale)}</span>
              <span className="ml-auto tabular-nums text-slate-400">{(a.share * 100).toFixed(1)}%</span>
            </li>
          ))}
          <li className="flex items-center gap-2 border-t border-white/10 pt-1.5 text-[11px] text-slate-400">
            <span className="h-2 w-2 shrink-0 rounded-full ring-2 ring-rose-400/60" style={{ background: RED }} />{t('server')}
          </li>
        </ul>
      )}

      {data && !data.configured && <p className="absolute inset-x-0 bottom-4 text-center text-xs text-slate-400">{t('notConfigured')}</p>}
      {data?.configured && !home && <p className="absolute inset-x-0 bottom-4 text-center text-xs text-slate-400">{t('noHome')}</p>}
    </section>
  )
}

function GlobeBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/50 text-slate-200 backdrop-blur-sm transition-colors hover:border-white/40 hover:text-white">
      {children}
    </button>
  )
}

/** great-circle distance in degrees */
function degrees(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180
  const c = Math.sin(lat1 * r) * Math.sin(lat2 * r) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lng1 - lng2) * r)
  return Math.acos(Math.min(1, Math.max(-1, c))) / r
}
