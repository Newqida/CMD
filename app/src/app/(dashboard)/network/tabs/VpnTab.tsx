'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ShieldCheck, ExternalLink, Copy, Check, Globe, KeyRound, Lock, Radio, AlertTriangle } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import type { ZtSnapshot, ZtMember } from '@/modules/zerotier/collect'

// VPN tab: the ZeroTier network and its members. Live from the ZeroTier Central API (modules/zerotier, needs
// ZEROTIER_API_TOKEN); without a token — the members described in site.json → external.zerotier.

interface Zerotier {
  network: string; role?: string; networkId?: string
  members?: { addr: string; name: string; ip: string; os?: string; arch?: string; role?: string; auth?: boolean }[]
}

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

  const networkId = live?.network?.id ?? zerotier.networkId ?? ''
  const subnet = live?.network?.subnets.join(', ') || zerotier.network
  // one member shape for both sources; site.json members carry no live state
  const members: (ZtMember & { role?: string; os?: string })[] = isLive
    ? live!.members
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
          <h2 className="lg-heading text-2xl md:text-3xl text-text-primary mb-1">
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
        <div className="col-span-12 lg:col-span-8 glass-card rounded-3xl p-6 relative overflow-hidden flex flex-col">
          <div className="flex justify-between items-start gap-4 flex-wrap">
            <h3 className="lg-heading text-lg text-page-accent flex items-center gap-2">
              <Globe size={16} /> {t('connectivity')}
            </h3>
            <div className="flex gap-2 flex-wrap">
              <StatChip label={tu('vpn.networkId')} value={networkId} onCopy={() => copy(networkId, 'nid')} copied={copied === 'nid'} />
              <StatChip label={tu('vpn.subnet')} value={subnet} onCopy={() => copy(subnet, 'sub')} copied={copied === 'sub'} />
            </div>
          </div>

          {!isLive && <p className="mt-4 text-xs text-text-muted">{live?.error ? t('apiError', { e: live.error }) : t('fromSite')}</p>}

          <div className="mt-5 overflow-x-auto">
            {members.length === 0 ? <p className="text-body text-text-muted">{t('noMembers')}</p> : (
              <table className="w-full text-body">
                <thead>
                  <tr className="text-left text-xs text-text-muted">
                    <th className="py-1.5 pr-3 font-normal">{t('colName')}</th>
                    <th className="py-1.5 pr-3 font-normal">{t('colIps')}</th>
                    {isLive && <th className="py-1.5 pr-3 font-normal">{t('colSeen')}</th>}
                    {isLive && <th className="py-1.5 pr-3 font-normal">{t('colVersion')}</th>}
                    {isLive && <th className="py-1.5 font-normal">{t('colPhysical')}</th>}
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
                      {isLive && <td className="py-2 lg-mono text-xs text-text-muted tabular-nums" style={{ textTransform: 'none' }}>{m.physicalIp ?? '—'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {networkId && (
            <a href={`https://my.zerotier.com/network/${networkId}`} target="_blank" rel="noreferrer"
              className="mt-4 self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-card text-xs text-text-muted hover:text-page-accent transition-colors">
              {t('manageCentral')} <ExternalLink size={11} />
            </a>
          )}
        </div>

        <div className="col-span-12 lg:col-span-4 space-y-4">
          <div className="glass-card rounded-3xl p-6">
            <h3 className="lg-heading text-base text-text-primary mb-3 flex items-center gap-2">
              <ShieldCheck size={14} className="text-page-accent" /> {t('reachability')}
            </h3>
            <div className="space-y-2">
              <StateRow label={t('centralApi')} ok={isLive} value={apiState} />
              {isLive && <StateRow label={t('privateNet')} ok={live!.network!.private} value={t(live!.network!.private ? 'yes' : 'no')} />}
            </div>
          </div>

          <div className="glass-card rounded-3xl p-6">
            <h3 className="lg-heading text-base text-text-primary mb-4">{t('threatMitigation')}</h3>
            <div className="space-y-5">
              <SecurityRow icon={<KeyRound size={16} className="text-page-accent" />} title={t('curve25519')} sub={t('curveSub')} />
              <SecurityRow icon={<Lock size={16} className="text-page-accent" />} title={t('salsa20')} sub={t('salsaSub')} />
              <SecurityRow icon={<Radio size={16} className="text-page-accent" />} title={t('p2p')} sub={t('p2pSub')} />
              <SecurityRow icon={<AlertTriangle size={16} className="text-amber-400" />} title={t('manualAuth')} sub={t('manualAuthSub')} />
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
          {copied ? <Check size={11} className="text-page-accent" /> : <Copy size={11} />}
        </button>
      )}
    </div>
  )
}

function SecurityRow({ icon, title, sub }: { icon: React.ReactNode; title: string; sub: string }) {
  return (
    <div className="flex items-start gap-3">
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div className="min-w-0">
        <p className="text-body text-text-primary">{title}</p>
        <p className="text-xs text-text-muted mt-0.5">{sub}</p>
      </div>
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
