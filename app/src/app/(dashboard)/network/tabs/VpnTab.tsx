'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  ShieldCheck, ExternalLink, Copy, Check, Globe,
  KeyRound, Lock, Radio, AlertTriangle,
} from 'lucide-react'

// VPN tab — Liquid Glass, 1:1 адаптация network-examples/vpn_page:
// Grid 12-col: слева большая "Global Connectivity" card с identity + peers,
// справа Security Matrix (описательно, без реальных toggles — сейчас нет API).
//
// Полная real-time интеграция с ZeroTier Central API — когда получим токен.
// Сейчас static + link на my.zerotier.com.

interface Zerotier {
  network: string; role?: string; networkId?: string
  members?: { addr: string; name: string; ip: string; os?: string; arch?: string; role?: string; auth?: boolean }[]
}

export default function VpnTab({ zerotier }: { zerotier: Zerotier }) {
  const tu = useTranslations('ui')
  const t = useTranslations('network.vpn')
  // сеть и участники — site.json → external.zerotier (members) и .env → ZEROTIER_NETWORK_ID
  const NETWORK_ID = zerotier.networkId ?? ''
  const KNOWN_MEMBERS = zerotier.members ?? []
  const [copied, setCopied] = useState<'nid' | 'sub' | null>(null)

  const copy = (val: string, kind: 'nid' | 'sub') => {
    navigator.clipboard.writeText(val).then(() => {
      setCopied(kind); setTimeout(() => setCopied(null), 1500)
    })
  }

  const authorized = KNOWN_MEMBERS.filter(m => m.auth).length
  const total = KNOWN_MEMBERS.length

  return (
    <div className="space-y-4">
      {/* Header pill — статус сети */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="lg-heading text-2xl md:text-3xl text-neutral-100 mb-1">
            <span className="text-page-accent">ZeroTier</span>
          </h2>
          <p className="text-sm text-text-muted">
            Managed mesh · {zerotier.role ?? 'VPN overlay'} · {zerotier.network}
          </p>
        </div>
        <div className="glass-card px-4 py-2 rounded-xl flex items-center gap-3">
          <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: 'var(--lg-tertiary)', boxShadow: '0 0 6px var(--lg-tertiary-glow)' }} />
          <span className="lg-mono text-[0.75rem]" style={{ color: 'var(--lg-tertiary)' }}>{t('active')}</span>
          <span className="w-px h-4 bg-white/10" />
          <span className="lg-mono text-[0.75rem] text-text-muted">
            Peers: <span className="text-page-accent">{authorized}</span>/{total}
          </span>
        </div>
      </div>

      {/* Grid: main card (Global Connectivity + peers) + right sidebar (Security) */}
      <div className="grid grid-cols-12 gap-4">
        {/* Left large card */}
        <div className="col-span-12 lg:col-span-8 glass-card rounded-3xl p-6 min-h-[500px] relative overflow-hidden flex flex-col">
          {/* Radial glow background */}
          <div
            className="absolute inset-0 opacity-40 pointer-events-none"
            style={{
              backgroundImage: 'radial-gradient(circle at 60% 45%, rgba(0,219,231,0.15), transparent 55%)',
            }}
          />
          <div className="relative z-10 flex justify-between items-start gap-4 flex-wrap">
            <h3 className="lg-heading text-lg text-page-accent flex items-center gap-2">
              <Globe size={16} /> Global Connectivity
            </h3>
            <div className="flex gap-2 flex-wrap">
              <StatChip label={tu('vpn.networkId')} value={NETWORK_ID} mono onCopy={() => copy(NETWORK_ID, 'nid')} copied={copied === 'nid'} />
              <StatChip label={tu('vpn.subnet')} value={zerotier.network} mono onCopy={() => copy(zerotier.network, 'sub')} copied={copied === 'sub'} />
            </div>
          </div>

          {/* Peers grid */}
          <div className="relative z-10 mt-6 space-y-2">
            <div className="lg-mono text-[0.6875rem] mb-1">Peer Nodes · {authorized} authorized</div>
            {KNOWN_MEMBERS.map(m => (
              <div key={m.addr} className="glass-row rounded-lg px-3 py-2.5 flex items-center gap-3">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    m.auth ? 'status-dot-up' : 'status-dot-down'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-neutral-100 truncate flex items-center gap-2">
                    {m.name}
                    <span className="lg-mono text-[0.6875rem] text-text-muted" style={{ textTransform: 'none' }}>
                      {m.addr}
                    </span>
                  </div>
                  <div className="lg-mono text-[0.6875rem] text-text-muted mt-0.5" style={{ textTransform: 'none' }}>
                    {m.role} · {m.os} {m.arch !== '?' ? m.arch : ''}
                  </div>
                </div>
                <div className="lg-mono text-[0.75rem] text-page-accent tabular-nums shrink-0" style={{ textTransform: 'none' }}>
                  {m.ip}
                </div>
              </div>
            ))}
          </div>

          <a
            href={`https://my.zerotier.com/network/${NETWORK_ID}`}
            target="_blank"
            rel="noreferrer"
            className="relative z-10 mt-4 self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-card text-xs text-text-muted hover:text-page-accent transition-colors"
          >
            Manage in ZeroTier Central <ExternalLink size={11} />
          </a>
        </div>

        {/* Right — Security & posture */}
        <div className="col-span-12 lg:col-span-4 space-y-4">
          <div className="glass-card rounded-3xl p-6">
            <h3 className="lg-heading text-base text-neutral-100 mb-4">{t('threatMitigation')}</h3>
            <div className="space-y-5">
              <SecurityRow
                icon={<KeyRound size={16} className="text-page-accent" />}
                title={t('curve25519')}
                sub="Elliptic-curve, forward secrecy"
              />
              <SecurityRow
                icon={<Lock size={16} className="text-page-accent" />}
                title={t('salsa20')}
                sub="Symmetric encryption per session"
              />
              <SecurityRow
                icon={<Radio size={16} className="text-page-accent" />}
                title={t('p2p')}
                sub="Direct UDP; fallback via ZT relays"
              />
              <SecurityRow
                icon={<AlertTriangle size={16} className="text-amber-400" />}
                title={t('manualAuth')}
                sub="Members joined must be approved by admin"
              />
            </div>
          </div>

          <div className="glass-card rounded-3xl p-6">
            <h3 className="lg-heading text-base text-neutral-100 mb-3 flex items-center gap-2">
              <ShieldCheck size={14} className="text-page-accent" /> Reachability
            </h3>
            <div className="space-y-2 text-sm">
              <ReachRow label={tu('vpn.ztIface')} ok />
              <ReachRow label={tu('vpn.route')} ok />
              <ReachRow label={tu('vpn.liveApi')} ok={false} note={tu('vpn.noToken')} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function StatChip({ label, value, mono, onCopy, copied }: {
  label: string
  value: string
  mono?: boolean
  onCopy?: () => void
  copied?: boolean
}) {
  const t = useTranslations('network.vpn')
  return (
    <div className="px-3 py-1.5 rounded-full bg-black/30 border border-white/10 flex items-center gap-2">
      <span className="lg-mono text-[0.6875rem]">{label}</span>
      <span className={`text-xs text-neutral-200 ${mono ? 'lg-mono' : ''}`} style={mono ? { textTransform: 'none' } : {}}>
        {value}
      </span>
      {onCopy && (
        <button onClick={onCopy} className="text-text-muted hover:text-page-accent" title={t('copy')}>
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
        <p className="text-sm text-neutral-100">{title}</p>
        <p className="text-[0.75rem] text-text-muted mt-0.5">{sub}</p>
      </div>
    </div>
  )
}

function ReachRow({ label, ok, note }: { label: string; ok: boolean; note?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span
        className={`w-1.5 h-1.5 rounded-full shrink-0 ${ok ? 'status-dot-up' : 'status-dot-idle'}`}
      />
      <span className="text-text-muted flex-1 truncate">{label}</span>
      {ok
        ? <span className="lg-mono text-[0.6875rem] text-page-accent">OK</span>
        : <span className="lg-mono text-[0.6875rem] text-text-muted">{note ?? 'n/a'}</span>}
    </div>
  )
}

