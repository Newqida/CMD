'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import InfoHint from '@/components/InfoHint'
import VpnInvite from './VpnInvite'
import { ShieldCheck, ExternalLink, Copy, Check, Globe, AlertTriangle, Trash2, Plus, UserCheck, UserX } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import type { ZtSnapshot, ZtMember } from '@/modules/zerotier/collect'

// VPN tab: the ZeroTier network and its members. Live from the ZeroTier Central API (modules/zerotier, needs
// ZEROTIER_API_TOKEN); without a token — the members described in site.json → external.zerotier.

interface Zerotier {
  network: string; role?: string; networkId?: string
  members?: { addr: string; name: string; ip: string; os?: string; arch?: string; role?: string; auth?: boolean }[]
}

// ZeroTier's free plan allows this many devices per network; warn when the network gets close
const FREE_LIMIT = 25

const since = (ms: number) => {
  const m = Math.max(1, Math.round((Date.now() - ms) / 60000))
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : m < 60 * 24 * 60 ? `${Math.round(m / 1440)}d` : `${Math.round(m / 43200)}mo`
}

export default function VpnTab({ zerotier }: { zerotier: Zerotier }) {
  const tu = useTranslations('ui')
  const t = useTranslations('network.vpn')
  const live = useAggEntry<ZtSnapshot>('slow.zerotier').data
  const isLive = !!live?.configured && !live.error && !!live.network
  const [copied, setCopied] = useState<'nid' | 'sub' | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [adding, setAdding] = useState<{ addr: string; name: string } | null>(null)

  // member changes go through /api/zerotier/members (admin); the snapshot is re-read server-side right after
  const act = async (addr: string, init: RequestInit) => {
    setBusy(addr); setErr(null)
    try {
      const r = await fetch(`/api/zerotier/members/${addr}`, { ...init, headers: { 'content-type': 'application/json' } })
      if (!r.ok) { setErr((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`); return false }
      return true
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return false } finally { setBusy(null) }
  }
  const setAuth = (addr: string, authorized: boolean) => act(addr, { method: 'POST', body: JSON.stringify({ authorized }) })
  const remove = (m: ZtMember) => { if (confirm(t('confirmRemove', { name: m.name || m.addr }))) void act(m.addr, { method: 'DELETE' }) }
  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (adding && await act(adding.addr.trim(), { method: 'POST', body: JSON.stringify({ authorized: true, name: adding.name }) })) setAdding(null)
  }

  const networkId = live?.network?.id ?? zerotier.networkId ?? ''
  // the network's own subnet: the route that holds the members' addresses (other routes are LANs behind gateways)
  const inCidr = (ip: string, cidr: string) => {
    const [net, bits] = cidr.split('/'), n = Number(bits)
    const num = (a: string) => a.split('.').reduce((x, o) => x * 256 + Number(o), 0)
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(net ?? '') || !(n > 0)) return false
    const size = 2 ** (32 - n)
    return Math.floor(num(ip) / size) === Math.floor(num(net) / size)
  }
  const memberIps = (live?.members ?? []).flatMap((m) => m.ips)
  const own = (live?.network?.subnets ?? []).filter((c) => memberIps.some((ip) => inCidr(ip, c)))
  const subnet = own.sort((a, b) => Number(b.split('/')[1]) - Number(a.split('/')[1]))[0] || zerotier.network
  // one member shape for both sources; site.json members carry no live state
  // members waiting for authorization first (a copy — the store data stays as it is)
  const members: (ZtMember & { role?: string; os?: string })[] = isLive
    ? [...live!.members].sort((a, b) => Number(a.authorized) - Number(b.authorized))
    : (zerotier.members ?? []).map(m => ({
        addr: m.addr, name: m.name, description: '', ips: m.ip ? [m.ip] : [], authorized: m.auth !== false,
        online: false, lastSeen: null, version: null, physicalIp: null, role: m.role, os: [m.os, m.arch !== '?' ? m.arch : ''].filter(Boolean).join(' '),
      }))
  const authorized = members.filter(m => m.authorized).length
  const online = members.filter(m => m.online).length

  const copy = (val: string, kind: 'nid' | 'sub') => {
    navigator.clipboard.writeText(val).then(() => { setCopied(kind); setTimeout(() => setCopied(null), 1500) })
  }

  const apiState = !live?.configured ? t('apiOff') : live.error ? t('apiError', { e: live.error }) : t('apiLive')

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="lg-heading text-lg font-semibold text-text-primary mb-1">
            <span className="text-page-accent">ZeroTier</span>
          </h2>
          <p className="text-xs text-text-muted">
            {t('managedMesh')} · {live?.network?.name || zerotier.role || t('overlay')} · {subnet}
          </p>
        </div>
        <div className="glass-card px-4 py-2 rounded-xl flex items-center gap-3">
          <span className={`w-2 h-2 rounded-full ${isLive ? 'status-dot-up' : 'status-dot-idle'}`} />
          <span className="lg-mono text-body" style={{ color: 'var(--lg-tertiary)' }}>{isLive ? t('active') : apiState}</span>
          <span className="w-px h-4 bg-hover/10" />
          <span className="lg-mono text-xs text-text-muted" style={{ textTransform: 'none' }}>
            {t('peersShown', { online, auth: authorized, total: members.length })}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 lg:col-span-8 glass-card rounded-3xl p-4 sm:p-5 relative overflow-hidden flex flex-col">
          <div className="flex justify-between items-start gap-4 flex-wrap">
            <h3 className="text-sm font-medium text-text-primary flex items-center gap-2">
              <Globe size={16} /> {t('connectivity')}
            </h3>
            <div className="flex gap-2 flex-wrap">
              <StatChip label={tu('vpn.networkId')} value={networkId} onCopy={() => copy(networkId, 'nid')} copied={copied === 'nid'} />
              <StatChip label={tu('vpn.subnet')} value={subnet} onCopy={() => copy(subnet, 'sub')} copied={copied === 'sub'} />
            </div>
          </div>

          {isLive && members.length >= FREE_LIMIT - 3 && (
            <p className="mt-4 flex items-center gap-2 text-xs text-amber-400"><AlertTriangle size={14} /> {t('limitWarn', { n: members.length, limit: FREE_LIMIT })}</p>
          )}
          {err && <p role="alert" className="mt-4 text-xs text-red-400">{t('actionFailed', { e: err })}</p>}
          {isLive && (adding ? (
            <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-border/60 bg-background/30 p-3">
              <label className="block">
                <span className="block text-xs mb-1"><span className="text-text-muted">{t('addAddr')}</span><span className="text-[11px] text-text-muted"> | {t('addAddrHint')}</span></span>
                <input className="input-field font-mono w-40" value={adding.addr} onChange={e => setAdding({ ...adding, addr: e.target.value })} placeholder="a1b2c3d4e5" pattern="[0-9a-fA-F]{10}" required autoFocus />
              </label>
              <label className="block">
                <span className="block text-xs mb-1"><span className="text-text-muted">{t('colName')}</span><span className="text-[11px] text-text-muted"> | {t('addNameHint')}</span></span>
                <input className="input-field w-48" value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} placeholder={t('addNamePh')} maxLength={64} />
              </label>
              <button type="submit" disabled={busy !== null} className="rounded-sm border border-accent/30 bg-accent/10 px-3 py-1.5 text-body text-accent hover:bg-accent/20 disabled:opacity-50">{t('addSubmit')}</button>
              <button type="button" onClick={() => setAdding(null)} className="rounded-sm border border-border px-3 py-1.5 text-body text-text-muted hover:text-text-primary">{tu('cancel')}</button>
            </form>
          ) : (
            <button type="button" onClick={() => { setErr(null); setAdding({ addr: '', name: '' }) }}
              className="mt-4 self-start inline-flex items-center gap-1.5 rounded-sm border border-accent/30 bg-accent/10 px-2.5 py-1 text-body text-accent hover:bg-accent/20">
              <Plus size={12} /> {t('addMember')}
            </button>
          ))}

          {!isLive && (live?.error
            ? <p className="mt-4 text-xs text-red-400">{t('apiError', { e: live.error })}</p>
            : <p className="mt-4 flex items-center gap-1.5 text-xs text-text-muted">{t('fromSiteShort')} <InfoHint text={t('fromSite')} /></p>)}

          <div className="mt-5 overflow-x-auto">
            {members.length === 0 ? <p className="text-body text-text-muted">{t('noMembers')}</p> : (
              <table className="w-full text-body">
                <thead>
                  <tr className="text-left text-xs text-text-muted">
                    <th className="py-1.5 pr-3 font-normal">{t('colName')}</th>
                    <th className="py-1.5 pr-3 font-normal">{t('colIps')}</th>
                    {isLive && <th className="py-1.5 pr-3 font-normal">{t('colSeen')}</th>}
                    {isLive && <th className="py-1.5 pr-3 font-normal">{t('colVersion')}</th>}
                    {isLive && <th className="py-1.5 pr-3 font-normal">{t('colPhysical')}</th>}
                    {isLive && <th className="py-1.5 font-normal text-right"><span className="sr-only">{t('colActions')}</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {members.map(m => (
                    <tr key={m.addr} className="border-t border-border/40 align-top">
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${!m.authorized ? 'status-dot-down' : m.online ? 'status-dot-up' : 'status-dot-idle'}`}
                            title={!m.authorized ? t('notAuthorized') : isLive ? t(m.online ? 'online' : 'offline') : undefined} />
                          <span className="text-text-primary">{m.name || m.addr}</span>
                        </div>
                        <div className="lg-mono text-xs text-text-muted mt-0.5 pl-4" style={{ textTransform: 'none' }}>
                          {[m.addr, m.description, m.role, m.os].filter(Boolean).join(' · ')}
                          {!m.authorized && <span className="text-red-400"> · {t('notAuthorized')}</span>}
                        </div>
                      </td>
                      <td className="py-2 pr-3 lg-mono text-page-accent tabular-nums" style={{ textTransform: 'none' }}>{m.ips.join(', ') || '—'}</td>
                      {isLive && <td className="py-2 pr-3 text-text-muted whitespace-nowrap">{m.online ? t('online') : m.lastSeen ? t('ago', { v: since(m.lastSeen) }) : t('never')}</td>}
                      {isLive && <td className="py-2 pr-3 lg-mono text-xs text-text-muted" style={{ textTransform: 'none' }}>{m.version ?? '—'}</td>}
                      {isLive && <td className="py-2 pr-3 lg-mono text-xs text-text-muted tabular-nums" style={{ textTransform: 'none' }}>{m.physicalIp ?? '—'}</td>}
                      {isLive && (
                        <td className="py-2 text-right whitespace-nowrap">
                          {m.authorized ? (
                            <button type="button" disabled={busy !== null} onClick={() => void setAuth(m.addr, false)} title={t('deauthorize')} aria-label={t('deauthorize')}
                              className="p-1.5 text-text-muted hover:text-amber-400 disabled:opacity-40"><UserX size={14} /></button>
                          ) : (
                            <button type="button" disabled={busy !== null} onClick={() => void setAuth(m.addr, true)} title={t('authorize')} aria-label={t('authorize')}
                              className="p-1.5 text-page-accent hover:opacity-80 disabled:opacity-40"><UserCheck size={14} /></button>
                          )}
                          <button type="button" disabled={busy !== null} onClick={() => remove(m)} title={t('remove')} aria-label={t('remove')}
                            className="p-1.5 text-text-muted hover:text-red-400 disabled:opacity-40"><Trash2 size={14} /></button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {networkId && (
            <a href={`https://my.zerotier.com/network/${networkId}`} target="_blank" rel="noreferrer"
              className="mt-4 self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-card text-xs text-text-muted hover:text-page-accent transition-colors">
              {t('manageCentral')} <ExternalLink size={12} />
            </a>
          )}
        </div>

        <div className="col-span-12 lg:col-span-4 space-y-4">
          {isLive && <VpnInvite networkId={networkId} waiting={members.length - authorized} />}
          <div className="glass-card rounded-3xl p-4 sm:p-5">
            <h3 className="text-sm font-medium text-text-primary mb-3 flex items-center gap-2">
              <ShieldCheck size={14} className="text-page-accent" /> {t('reachability')}
            </h3>
            <div className="space-y-2">
              <StateRow label={t('centralApi')} ok={isLive} value={apiState} />
              {isLive && <StateRow label={t('privateNet')} ok={live!.network!.private} value={t(live!.network!.private ? 'yes' : 'no')} />}
            </div>
          </div>

        </div>
      </div>
    </div>
  )
}

function StatChip({ label, value, onCopy, copied }: { label: string; value: string; onCopy?: () => void; copied?: boolean }) {
  const t = useTranslations('network.vpn')
  return (
    <div className="px-3 py-1.5 rounded-full bg-background/60 border border-hover/10 flex items-center gap-2">
      <span className="lg-mono text-body">{label}</span>
      <span className="text-body text-text-primary lg-mono" style={{ textTransform: 'none' }}>{value || '—'}</span>
      {onCopy && value && (
        <button onClick={onCopy} className="text-text-muted hover:text-page-accent" title={t('copy')} aria-label={t('copy')}>
          {copied ? <Check size={12} className="text-page-accent" /> : <Copy size={12} />}
        </button>
      )}
    </div>
  )
}

function StateRow({ label, ok, value }: { label: string; ok: boolean; value: string }) {
  return (
    <div className="flex items-center gap-2 text-body">
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${ok ? 'status-dot-up' : 'status-dot-idle'}`} />
      <span className="text-text-muted flex-1 truncate text-xs">{label}</span>
      <span className={`lg-mono text-xs ${ok ? 'text-page-accent' : 'text-text-muted'}`} style={{ textTransform: 'none' }}>{value}</span>
    </div>
  )
}
