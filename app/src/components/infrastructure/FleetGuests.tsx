'use client'

// Containers and VMs of the servers that report through agents or are read by a collector, under the drawing of the
// racks: server by server, a card each, which opens the guest's own page. Data — GET /api/servers/guests.

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Box, ChevronRight, Monitor, Server } from 'lucide-react'
import type { FleetGuest, FleetHost } from '@/lib/fleetGuests'
import { fmtUptime, Meter, VLAN_TONE } from './guestCard'

const REFRESH_MS = 20_000
const FILTERS = ['all', 'running', 'stopped'] as const

export default function FleetGuests({ initial }: { initial: FleetHost[] }) {
  const t = useTranslations('infrastructure')
  const [hosts, setHosts] = useState(initial)
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all')
  useEffect(() => {
    let alive = true
    const timer = setInterval(async () => {
      const r = await fetch('/api/servers/guests', { cache: 'no-store' }).catch(() => null)
      if (r?.ok && alive) setHosts(((await r.json()) as { hosts: FleetHost[] }).hosts)
    }, REFRESH_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  const all = hosts.flatMap((h) => h.guests)
  const running = all.filter((g) => g.status === 'running').length
  const count = { all: all.length, running, stopped: all.length - running }

  return (
    <section className="bg-surface border border-border rounded-xl p-4 space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-text-primary text-sm font-medium">{t('hw.guestsTitle')}</h2>
        <div className="flex rounded-sm border border-border overflow-hidden text-[0.6875rem] leading-4">
          {FILTERS.map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
              className={`px-1.5 py-0.5 font-mono transition-colors ${filter === f ? 'bg-accent/15 text-accent' : 'text-text-muted hover:text-text-primary'}`}>
              {t(`filters.${f}`)}<span className="ml-1 opacity-70">{count[f]}</span>
            </button>
          ))}
        </div>
      </div>
      {all.length === 0 && hosts.every((h) => h.ok) && <p className="text-xs text-text-muted py-8 text-center">{t('table.none')}</p>}
      {hosts.map((h) => {
        const shown = h.guests.filter((g) => filter === 'all' || (g.status === 'running') === (filter === 'running'))
        if (h.ok && shown.length === 0) return null
        return (
          <div key={h.id} className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
              <Link href={`/servers/${h.id}`} className="flex items-center gap-1.5 text-text-primary hover:text-accent"><Server size={13} className="text-text-muted self-center" />{h.name}</Link>
              {h.place && <span className="text-text-muted">{h.place}</span>}
              {h.ok
                ? <span className="text-text-muted font-mono">{h.guests.filter((g) => g.status === 'running').length} / {h.guests.length}</span>
                : <span className="text-warn">{t('places.guestsSilent')}</span>}
            </div>
            {shown.length > 0 && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {shown.map((g) => <Guest key={g.vmid} g={g} href={`/servers/${h.id}/guests/${g.vmid}`} />)}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}

function Guest({ g, href }: { g: FleetGuest; href: string }) {
  const th = useTranslations('infrastructure.hw')
  const on = g.status === 'running'
  const Icon = g.type === 'lxc' ? Box : Monitor
  return (
    <Link href={href} className={`group block rounded-lg border px-3 py-2.5 transition-colors hover:border-accent/50 ${on ? 'border-border bg-background/40' : 'border-border/50 bg-background/20 opacity-70 hover:opacity-100'}`}>
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${on ? 'bg-accent' : 'bg-text-muted/40'}`} />
        <Icon size={14} className="text-text-muted shrink-0" />
        <span className="text-body text-text-primary truncate">{g.name}</span>
        <span className="font-mono text-xs text-text-muted shrink-0">{g.type === 'lxc' ? 'CT' : 'VM'} {g.vmid}</span>
        <ChevronRight size={14} className="ml-auto text-text-muted group-hover:text-accent" />
      </div>
      <div className="mt-1.5 flex min-h-5 flex-wrap items-center gap-1.5 text-xs text-text-muted">
        {g.vlan !== null && <span className={`rounded-sm border px-1.5 py-px font-mono ${VLAN_TONE[g.vlan] ?? 'text-text-muted border-border'}`}>VLAN {g.vlan}</span>}
        {g.ip && <span className="font-mono">{g.ip}</span>}
        {g.uptime ? <span className="ml-auto">{th('uptime', { v: fmtUptime(g.uptime) })}</span> : null}
      </div>
      <div className="mt-2 space-y-1">
        <Meter label="CPU" ratio={g.cpu} />
        <Meter label="RAM" ratio={g.mem !== null && g.maxmem ? g.mem / g.maxmem : null} />
      </div>
    </Link>
  )
}
