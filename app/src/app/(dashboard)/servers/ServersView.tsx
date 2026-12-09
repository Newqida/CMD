'use client'

// Locations and the servers in them. One location — no reason to make people open it first, so its
// servers are shown straight away. Figures are refreshed every 15 s, the same as everywhere else.

import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { MapPin, Server as ServerIcon, ChevronRight } from 'lucide-react'
import { usePolling } from '@/lib/usePolling'
import type { ServerLocation, ServerSummary } from '@/lib/agentServers'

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
  if (d >= 1) return t('days', { n: d })
  return t('hours', { n: Math.max(1, Math.floor(sec / 3600)) })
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
    <Link href={`/servers/${s.id}`}
      className="block bg-surface border border-border rounded-xl p-4 hover:border-accent/50 transition-colors">
      <div className="flex items-center gap-2 mb-3">
        <ServerIcon size={16} className="text-accent shrink-0" />
        <span className="font-medium text-text-primary truncate">{s.name}</span>
        <span className={`ml-auto flex items-center gap-1.5 text-xs text-text-muted shrink-0`}>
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
      <div className="flex items-center gap-3 mt-3 text-xs text-text-muted">
        <span className="truncate">{s.os ?? '—'}</span>
        <span className="ml-auto shrink-0">{t('up')} {uptime(s.uptimeSec, t)}</span>
      </div>
    </Link>
  )
}

export default function ServersView({ initial }: { initial: ServerLocation[] }) {
  const t = useTranslations('servers')
  const [locations, setLocations] = useState(initial)

  usePolling(async (alive) => {
    const r = await fetch('/api/servers', { cache: 'no-store' })
    if (!r.ok) return
    const data = (await r.json()) as { locations: ServerLocation[] }
    if (alive()) setLocations(data.locations)
  }, 15000, [])

  const total = locations.reduce((n, l) => n + l.servers.length, 0)
  if (total === 0) {
    return (
      <div className="bg-surface border border-border rounded-xl p-8 text-center text-sm text-text-muted">
        {t('none')}
      </div>
    )
  }
  // a single location is not worth a screen of its own: show its servers at once
  const flat = locations.length === 1

  return (
    <div className="space-y-6">
      {locations.map((l) => (
        <section key={l.name ?? ''} className="space-y-3">
          {!flat && (
            <h2 className="flex items-center gap-2 text-sm font-medium text-text-primary">
              <MapPin size={14} className="text-accent" />
              {l.name ?? t('noLocation')}
              <span className="text-xs text-text-muted font-normal">{t('count', { n: l.servers.length })}</span>
              <ChevronRight size={14} className="text-text-muted" />
            </h2>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {l.servers.map((s) => <ServerCard key={s.id} s={s} />)}
          </div>
        </section>
      ))}
    </div>
  )
}
