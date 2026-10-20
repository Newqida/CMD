'use client'

// One domain card of the Domain tab: icon tile coloured by the proxy status, headline and service title,
// STATUS / RECORDS / TTL, the probe result and a menu (edit, delete) in a portal.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import type { Probe } from '@/lib/collect/collectors/monitoring'
import { Globe, Cloud, ShieldCheck, Router, Pencil, Trash2, MoreVertical } from 'lucide-react'
import type { CfRecord } from './RecordModal'
import { useInventory } from '@/hooks/useInventory'

export interface DomainGroup {
  name:     string
  records:  CfRecord[]
  typeCount: Record<string, number>
  minTtl:   number
  anyProxied: boolean
  allProxied: boolean
}

function domainIcon(g: DomainGroup): { Icon: typeof Globe; palette: 'teal' | 'sky' | 'purple' | 'rose' } {
  if (g.allProxied) return { Icon: ShieldCheck, palette: 'teal' }
  if (g.anyProxied) return { Icon: Cloud,       palette: 'teal' }
  const sub = g.name.split('.')[0]
  if (['proxmox', 'command-center'].includes(sub)) return { Icon: Router, palette: 'sky' }
  return { Icon: Globe, palette: 'sky' }
}

const PALETTE_COLOR: Record<'teal'|'sky'|'purple'|'rose', string> = {
  teal:   'rgb(var(--accent))',
  sky:    'var(--chart-6)',
  purple: 'var(--chart-8)',
  rose:   'rgb(var(--c-bad))',
}

export default function DomainCard({ group, probe, onEdit, onRefresh }: {
  group: DomainGroup
  probe: Probe | null
  onEdit: (r: CfRecord) => void
  onRefresh: () => void
}) {
  const tu = useTranslations('ui')
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { Icon, palette } = domainIcon(group)
  const tp = useTranslations('network.probe')
  const inv = useInventory()

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); triggerRef.current?.focus() } }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [menuOpen])

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) {
      setMenuPos({
        top: rect.bottom + 4,
        right: window.innerWidth - rect.right,
      })
    }
    setMenuOpen(true)
  }
  const color = PALETTE_COLOR[palette]

  const recordsSummary = Object.entries(group.typeCount)
    .map(([t, n]) => `${n} ${t}`)
    .join(', ')

  const ttlStr = group.records.every(r => r.ttl === 1) ? tu('msg.ttlAuto') : `${group.minTtl}s`

  const primary = group.records[0]
  const isPrimaryEditable = group.records.length === 1

  const del = async () => {
    if (!confirm(tu('msg.dnsDeleteConfirm', { type: primary.type, name: primary.name, content: primary.content }))) return
    setMenuOpen(false)
    const r = await fetch(`/api/cloudflare/dns/${encodeURIComponent(primary.id)}`, { method: 'DELETE' })
    if (r.ok) onRefresh()
    else alert(tu('msg.failed', { e: `HTTP ${r.status}` }))
  }

  return (
    // the status colour sits on the icon tile and the status dot; no side stripe (UI audit P3)
    <div className="glass-card rounded-xl p-4 flex flex-col md:flex-row md:items-center gap-6 group transition-colors hover:bg-hover/5">
      <div className="flex items-center gap-4 min-w-0 md:min-w-[280px]">
        <div
          className="w-12 h-12 rounded-xl flex items-center justify-center"
          style={{ background: `color-mix(in srgb, ${color} 8%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 20%, transparent)`, color }}
        >
          <Icon size={16} />
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-text-primary truncate">{group.name}</h3>
          {/* the service title from the site description (site.json → services), otherwise just "DNS records" */}
          <p className="lg-mono text-xs text-text-muted mt-0.5">{inv?.services.find(s => s.domain === group.name)?.title ?? tu('msg.dnsGroup')}</p>
        </div>
      </div>

      <div className="flex-1 grid grid-cols-2 md:grid-cols-3 gap-4">
        <div>
          <p className="lg-mono text-body">{tu('dns.status')}</p>
          <div className="flex items-center gap-2 mt-1">
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: color, boxShadow: `0 0 6px ${color}` }}
            />
            <span className="lg-mono text-body" style={{ color }}>
              {group.anyProxied ? tu('msg.proxied') : tu('msg.dnsOnly')}
            </span>
          </div>
        </div>
        <div>
          <p className="lg-mono text-body">{tu('dns.records')}</p>
          <span className="lg-mono text-body text-text-primary" style={{ textTransform: 'none' }}>{recordsSummary}</span>
        </div>
        {/* Availability — blackbox probe from inside the network (normal.probes collector). Instead of TTL: TTL is almost always Auto. */}
        <div className="hidden md:block" title={probe ? `${tp('hint')} · TTL ${ttlStr}` : `TTL ${ttlStr}`}>
          <p className="lg-mono text-body">{tu('dns.availability')}</p>
          {probe ? (
            <>
              <div className="flex items-center gap-2 mt-1">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: probe.ok ? 'rgb(var(--c-ok))' : 'rgb(var(--c-bad))', boxShadow: `0 0 6px ${probe.ok ? 'rgb(var(--c-ok))' : 'rgb(var(--c-bad))'}` }}
                />
                <span className="lg-mono text-body" style={{ color: probe.ok ? 'rgb(var(--c-ok))' : 'rgb(var(--c-bad))', textTransform: 'none' }}>
                  {probe.ok ? tp('up') : tp('down')}
                  {probe.ok && probe.durationSec !== null ? ` · ${Math.round(probe.durationSec * 1000)} ms` : ''}
                  {!probe.ok && probe.httpStatus ? ` · ${tp('http', { code: probe.httpStatus })}` : ''}
                </span>
              </div>
              <p className="lg-mono text-xs text-text-muted mt-0.5" style={{ textTransform: 'none' }}>
                {probe.sslDaysLeft !== null && (
                  <span className={probe.sslDaysLeft < 7 ? 'text-rose-300' : probe.sslDaysLeft < 21 ? 'text-amber-300' : ''}>
                    {tp('ssl', { d: probe.sslDaysLeft })}
                  </span>
                )}
                {probe.sslDaysLeft !== null && probe.avail24h !== null ? ' · ' : ''}
                {probe.avail24h !== null && (
                  <span className={probe.avail24h < 0.99 ? 'text-rose-300' : ''}>
                    {tp('day', { p: (probe.avail24h * 100).toFixed(probe.avail24h === 1 ? 0 : 2) })}
                  </span>
                )}
              </p>
            </>
          ) : (
            <span className="lg-mono text-body text-text-muted" style={{ textTransform: 'none' }}>{tp('none')}</span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isPrimaryEditable && (
          <button aria-label={tu('edit')}
            onClick={() => onEdit(primary)}
            className="p-2 rounded-lg text-text-muted hover:text-page-accent hover:bg-hover/5 transition-colors text-xs"
            title={tu('edit')}
          >
            <Pencil size={14} />
          </button>
        )}
        <div>
          <button aria-label={tu('msg.moreActions')} aria-expanded={menuOpen} aria-haspopup="menu"
            ref={triggerRef}
            onClick={() => menuOpen ? setMenuOpen(false) : openMenu()}
            className="p-2 rounded-lg text-text-muted hover:text-page-accent hover:bg-hover/5 transition-colors text-xs"
          >
            <MoreVertical size={14} />
          </button>
          {menuOpen && menuPos && typeof document !== 'undefined' && createPortal(
            <>
              {/* Backdrop: clicking outside closes the menu. z-[9998], the menu is z-[9999]. */}
              {/* click outside closes the menu (Escape too — see the effect above) */}
              <div aria-hidden="true" className="fixed inset-0 z-9998" onClick={() => setMenuOpen(false)} />
              <div
                className="fixed z-9999 glass-card rounded-lg py-1 min-w-[180px] shadow-2xl"
                style={{
                  top: menuPos.top,
                  right: menuPos.right,
                  background: 'rgba(20, 24, 32, 0.92)',
                  backdropFilter: 'blur(24px)',
                }}
              >
                {group.records.map(r => (
                  <button
                    key={r.id}
                    onClick={() => { setMenuOpen(false); onEdit(r) }}
                    className="w-full text-left px-3 py-1.5 text-body text-text-primary/80 hover:bg-hover/5 flex items-center gap-2"
                  >
                    <Pencil size={12} /> Edit {r.type}
                  </button>
                ))}
                {isPrimaryEditable && (
                  <button
                    onClick={del}
                    className="w-full text-left px-3 py-1.5 text-body text-rose-400 hover:bg-hover/5 flex items-center gap-2"
                  >
                    <Trash2 size={12} /> Delete record
                  </button>
                )}
              </div>
            </>,
            document.body,
          )}
        </div>
      </div>
    </div>
  )
}
