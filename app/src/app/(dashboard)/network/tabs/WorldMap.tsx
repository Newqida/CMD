'use client'

import { useLocale, useTranslations } from 'next-intl'
import { countryName } from '@/lib/countryName'
import { useEffect, useMemo, useState } from 'react'
import { geoPath, geoNaturalEarth1 } from 'd3-geo'
import { feature } from 'topojson-client'
import type { GeometryObject, Topology } from 'topojson-specification'
import type { Feature, FeatureCollection, Geometry, GeoJsonProperties } from 'geojson'
import { Globe } from 'lucide-react'
import { usePolling } from '@/lib/usePolling'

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

// the map file names countries in English; the tooltip shows them in the UI language
const NAME_TO_ISO2 = new Map(Object.entries(ISO2_TO_NAME).map(([code, name]) => [name.toLowerCase(), code]))

interface CountryStat { country: string; requests: number }
interface CountriesResp { configured: boolean; countries?: CountryStat[] }

interface Props { className?: string }

export default function WorldMap({ className }: Props) {
  const tu = useTranslations('ui')
  const locale = useLocale()
  const localName = (mapName: string) => { const code = NAME_TO_ISO2.get(mapName.toLowerCase()); return code ? countryName(code, locale) : mapName }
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

  usePolling(async (alive) => {
    const r = await fetch('/api/cloudflare/countries')
    if (!r.ok) return
    const j = (await r.json()) as CountriesResp
    if (alive()) setCountries(j.countries ?? [])
  }, 30_000, [])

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

  // Country outlines are computed once (geoPath over ~180 shapes is the expensive part) and the <path> list is
  // rebuilt only when traffic changes — hovering a country updates the tooltip, not the whole map.
  const shapes = useMemo(() => (geo && pathGen ? geo.features.map((f: Feature<Geometry, GeoJsonProperties>) => ({
    name: String((f.properties as { name?: string } | null)?.name ?? '?'),
    d: pathGen(f) ?? '',
  })) : []), [geo, pathGen])
  const countryPaths = useMemo(() => shapes.map((c, i) => {
    const req = trafficByName.get(c.name.toLowerCase()) ?? 0
    // log-scale fill opacity
    const t = req > 0 ? 0.15 + (Math.log10(req + 1) / Math.log10(maxReq + 1)) * 0.65 : 0
    return (
      <path
        key={i}
        d={c.d}
        fill={req > 0 ? `rgba(var(--page-accent-r), var(--page-accent-g), var(--page-accent-b), ${t.toFixed(2)})` : 'transparent'}
        stroke={req > 0 ? 'rgba(var(--page-accent-r), var(--page-accent-g), var(--page-accent-b), 0.75)' : 'rgb(var(--hover) / 0.12)'}
        strokeWidth={req > 0 ? 0.5 : 0.35}
        onMouseEnter={(e) => setHover({ name: c.name, requests: req, x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY })}
        className="wm-country cursor-pointer"
      />
    )
  }), [shapes, trafficByName, maxReq])

  if (!geo || !pathGen) {
    return (
      <div className={`glass-card rounded-2xl p-6 ${className ?? ''}`}>
        <div className="flex items-center gap-2 mb-4">
          <Globe size={14} className="text-page-accent" />
          <span className="lg-mono text-sm font-medium uppercase tracking-wide">{tu('msg.worldLoading')}</span>
        </div>
        <div className="w-full h-64 rounded-lg bg-hover/[0.02] flex items-center justify-center">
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
          <span className="lg-mono text-sm font-medium uppercase tracking-wide">{tu('msg.worldTitle', { hours: 23 })}</span>
        </div>
        <span className="lg-mono text-body" style={{ textTransform: 'none' }}>
          {tu('msg.countriesTotal', { c: countries.length, r: countries.reduce((s, c) => s + c.requests, 0).toLocaleString(locale) })}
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
          {countryPaths}
        </svg>

        {hover && (
          <div
            className="absolute pointer-events-none rounded-md border border-border px-2.5 py-1.5 text-body whitespace-nowrap"
            style={{
              left: `${hover.x + 12}px`,
              top:  `${hover.y - 8}px`,
              background: 'rgba(20, 24, 32, 0.95)',
            }}
          >
            <div className="text-text-primary">{localName(hover.name)}</div>
            <div className="lg-mono text-body text-page-accent" style={{ textTransform: 'none' }}>
              {hover.requests > 0 ? tu('msg.req', { n: hover.requests.toLocaleString(locale) }) : tu('msg.noTraffic')}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
