'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useState } from 'react'
import { geoPath, geoNaturalEarth1 } from 'd3-geo'
import { feature } from 'topojson-client'
import type { GeometryObject, Topology } from 'topojson-specification'
import type { Feature, FeatureCollection, Geometry, GeoJsonProperties } from 'geojson'
import { Globe } from 'lucide-react'

// World map — country outlines only. Countries with traffic are highlighted with a
// page-accent gradient (opacity ∝ requests). Hover — tooltip with the count.
//
// Implementation:
// - world-atlas countries-110m.json (topojson, ~90KB gzip)
// - geoNaturalEarth1 projection — balanced proportions
// - fills — transparent base, hover increases opacity
// - active countries get a colour on a log-shifted scale

// world-atlas names are indexed by ISO 3166 numeric. We need a mapping → alpha-2.
// We use the short lookup in countries-110m.json itself (properties.name).
// An embedded table can map alpha-2 → id.

const ISO2_TO_NAME: Record<string, string> = {
  US: 'United States of America', PL: 'Poland', DE: 'Germany', GB: 'United Kingdom',
  FR: 'France', NL: 'Netherlands', RU: 'Russia', UA: 'Ukraine',
  BY: 'Belarus', LT: 'Lithuania', LV: 'Latvia', EE: 'Estonia',
  SE: 'Sweden', FI: 'Finland', NO: 'Norway', DK: 'Denmark',
  CA: 'Canada', BR: 'Brazil', CN: 'China', JP: 'Japan',
  KR: 'South Korea', IN: 'India', SG: 'Singapore', AU: 'Australia',
  ES: 'Spain', IT: 'Italy', TR: 'Turkey', BE: 'Belgium',
  CH: 'Switzerland', AT: 'Austria', IE: 'Ireland', RO: 'Romania',
  BA: 'Bosnia and Herzegovina', CZ: 'Czechia', HU: 'Hungary', SK: 'Slovakia',
  BG: 'Bulgaria', GR: 'Greece', PT: 'Portugal',
}

interface CountryStat { country: string; requests: number }
interface CountriesResp { configured: boolean; countries?: CountryStat[] }

interface Props { className?: string }

export default function WorldMap({ className }: Props) {
  const tu = useTranslations('ui')
  const [geo, setGeo] = useState<FeatureCollection | null>(null)
  const [countries, setCountries] = useState<CountryStat[]>([])
  const [hover, setHover] = useState<{ name: string; requests: number; x: number; y: number } | null>(null)

  useEffect(() => {
    // Load topojson lazily — keep it out of the initial bundle
    import('world-atlas/countries-110m.json').then(mod => {
      const topo = mod.default as unknown as Topology
      const countriesFC = feature(topo, topo.objects.countries as GeometryObject) as unknown as FeatureCollection
      setGeo(countriesFC)
    })
  }, [])

  useEffect(() => {
    let alive = true
    const load = async () => {
      const r = await fetch('/api/cloudflare/countries')
      if (!r.ok) return
      const j = (await r.json()) as CountriesResp
      if (alive) setCountries(j.countries ?? [])
    }
    load()
    const id = setInterval(load, 30_000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  // Build name → requests map
  const trafficByName = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of countries) {
      const name = ISO2_TO_NAME[c.country]
      if (!name) continue
      m.set(name.toLowerCase(), c.requests)
    }
    return m
  }, [countries])

  const maxReq = useMemo(() => Math.max(...countries.map(c => c.requests), 1), [countries])

  const projection = useMemo(() => {
    if (!geo) return null
    return geoNaturalEarth1().fitSize([980, 460], geo)
  }, [geo])

  const pathGen = useMemo(() => projection ? geoPath(projection) : null, [projection])

  if (!geo || !pathGen) {
    return (
      <div className={`glass-card rounded-2xl p-6 ${className ?? ''}`}>
        <div className="flex items-center gap-2 mb-4">
          <Globe size={14} className="text-page-accent" />
          <span className="lg-mono text-sm font-medium uppercase tracking-wide">World Traffic · loading map…</span>
        </div>
        <div className="w-full h-64 rounded-lg bg-white/[0.02] flex items-center justify-center">
          <span className="text-text-muted text-xs">{tu('dns.topology')}</span>
        </div>
      </div>
    )
  }

  return (
    <div className={`glass-card rounded-2xl p-5 relative ${className ?? ''}`}>
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Globe size={14} className="text-page-accent" />
          <span className="lg-mono text-sm font-medium uppercase tracking-wide">Web Traffic by Country · 23h</span>
        </div>
        <span className="lg-mono text-body" style={{ textTransform: 'none' }}>
          {countries.length} countries · {countries.reduce((s, c) => s + c.requests, 0).toLocaleString('en-US')} requests
        </span>
      </div>

      <div className="relative w-full">
        <svg
          viewBox="0 0 980 460"
          className="w-full h-auto"
          onMouseLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="wm-glow" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b))" stopOpacity="0.9" />
              <stop offset="1" stopColor="rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b))" stopOpacity="0.5" />
            </linearGradient>
          </defs>
          {geo.features.map((f: Feature<Geometry, GeoJsonProperties>, i) => {
            const name = String((f.properties as { name?: string } | null)?.name ?? '').toLowerCase()
            const req = trafficByName.get(name) ?? 0
            // log-scale fill opacity
            const t = req > 0 ? 0.15 + (Math.log10(req + 1) / Math.log10(maxReq + 1)) * 0.65 : 0
            const d = pathGen(f) ?? ''
            return (
              <path
                key={i}
                d={d}
                fill={req > 0 ? `rgba(var(--page-accent-r), var(--page-accent-g), var(--page-accent-b), ${t.toFixed(2)})` : 'transparent'}
                stroke={req > 0
                  ? 'rgba(var(--page-accent-r), var(--page-accent-g), var(--page-accent-b), 0.75)'
                  : 'rgba(255,255,255,0.12)'}
                strokeWidth={req > 0 ? 0.5 : 0.35}
                onMouseEnter={(e) => setHover({
                  name: (f.properties as { name?: string } | null)?.name ?? '?',
                  requests: req,
                  x: e.nativeEvent.offsetX,
                  y: e.nativeEvent.offsetY,
                })}
                className="transition-colors cursor-pointer hover:brightness-125"
              />
            )
          })}
        </svg>

        {hover && (
          <div
            className="absolute pointer-events-none glass-card rounded-md px-2.5 py-1.5 text-body whitespace-nowrap"
            style={{
              left: `${hover.x + 12}px`,
              top:  `${hover.y - 8}px`,
              background: 'rgba(20, 24, 32, 0.95)',
            }}
          >
            <div className="text-neutral-100">{hover.name}</div>
            <div className="lg-mono text-body text-page-accent" style={{ textTransform: 'none' }}>
              {hover.requests > 0 ? `${hover.requests.toLocaleString('en-US')} req` : 'no traffic'}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
