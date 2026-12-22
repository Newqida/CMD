'use client'

// The power of one server through its iDRAC / iLO: is it on, turn it on, restart it. It is read and carried out by the
// collector that reaches the controller over the network, so it is here for the moment nothing else is — the server is
// down, and its agent with it (lib/serverPower.ts). Shown to an admin who may act on the server.

import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { AlertTriangle, Loader2, Power } from 'lucide-react'
import Modal from '@/components/Modal'
import { usePolling } from '@/lib/usePolling'
import type { PowerControl } from '@/lib/serverPower'
import type { PowerAction } from '@/lib/sourceTasks'

const STATES = ['waiting', 'late', 'done', 'refused', 'not-allowed', 'unsupported', 'error'] as const
const SHOWN_MS = 60 * 60_000
const BTN = 'rounded-md border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-50 '
const QUIET = `${BTN}border-border text-text-muted hover:text-text-primary`

export default function ServerPower({ id, name, initial }: { id: string; name: string; initial: PowerControl }) {
  const t = useTranslations('serverPower')
  const [p, setP] = useState(initial)
  const [asking, setAsking] = useState<Exclude<PowerAction, 'on'> | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.parse(initial.last?.at ?? '') || 0)

  const url = `/api/servers/${encodeURIComponent(id)}/power`
  usePolling(async (alive) => {
    const r = await fetch(url, { cache: 'no-store' }).catch(() => null)
    const j = r?.ok ? (await r.json()) as { power: PowerControl | null } : null
    if (alive() && j?.power) { setP(j.power); setNow(Date.now()) }
  }, 5000, [id])

  const send = async (body: { action: PowerAction } | { autoOn: boolean }) => {
    setBusy(true); setFailed(false)
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    if (r?.ok) { setP(((await r.json()) as { power: PowerControl }).power); setNow(Date.now()) } else setFailed(true)
    setBusy(false); setAsking(null); setTyped('')
  }

  if (p.state === 'none') return null
  const works = p.state === 'ready', waiting = p.last?.state === 'waiting'
  const last = p.last && now - Date.parse(p.last.at) < SHOWN_MS ? p.last : null
  const state = last && (STATES.find((s) => s === last.state) ?? 'error')
  const action = last && 'action' in last.ask ? last.ask.action : null

  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2 text-sm font-medium text-text-primary"><Power size={16} className={p.on === false ? 'text-bad' : 'text-accent'} />{t('title')}</h2>
        <span className={`text-sm ${p.on === false ? 'text-bad' : p.on ? 'text-accent' : 'text-text-muted'}`}>{t(p.on === null ? 'unknown' : p.on ? 'on' : 'off')}</span>
        <span className="text-xs text-text-muted">{t('through', { address: p.address, collector: p.collector })}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {p.on === false && <button type="button" disabled={!works || busy || waiting} onClick={() => void send({ action: 'on' })} className={`${BTN}border-accent/40 bg-accent/10 text-accent hover:bg-accent/20`}>{t('act.on')}</button>}
          {p.on !== false && <>
            {p.via !== 'ipmi' && <button type="button" disabled={!works || busy || waiting} onClick={() => setAsking('restart')} className={QUIET}>{t('act.restart')}</button>}
            <button type="button" disabled={!works || busy || waiting} onClick={() => setAsking('off')} className={QUIET}>{t('act.off')}</button>
            <button type="button" disabled={!works || busy || waiting} onClick={() => setAsking('force')} className={`${BTN}border-bad/40 text-bad hover:bg-bad/10`}>{t('act.force')}</button>
          </>}
        </div>
      </div>

      <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs text-text-primary">
        <input type="checkbox" role="switch" checked={p.autoOn} disabled={busy || p.state === 'old'} onChange={(e) => void send({ autoOn: e.target.checked })} className="mt-px h-4 w-4 accent-[rgb(var(--accent))]" />
        <span>{t('auto')} <span className="text-text-muted">{t('autoHint')}</span></span>
      </label>

      {p.state === 'silent' && <p className="mt-2 flex items-start gap-1.5 text-xs text-warn"><AlertTriangle size={13} className="mt-px shrink-0" />{t('silent')}</p>}
      {p.state === 'old' && <p className="mt-2 text-xs text-text-muted">{t('old', { name: p.collector })} <Link href="/settings?tab=agents" className="text-accent hover:underline">{t('toAgents')}</Link></p>}
      {works && p.resting && <p className="mt-2 text-xs text-text-muted">{t('resting')}</p>}
      {last && state && action && (
        <p className={`mt-2 flex items-start gap-1.5 text-xs ${state === 'done' ? 'text-accent' : state === 'waiting' ? 'text-text-muted' : 'text-warn'}`} title={last.detail || undefined}>
          {state === 'waiting' && <Loader2 size={13} className="mt-px shrink-0 animate-spin" />}
          <span>{t(`act.${action}`)} · {last.by}: {t(`state.${state}`)}</span>
        </p>
      )}
      {failed && <p role="alert" className="mt-2 text-xs text-bad">{t('failed')}</p>}

      {asking && (
        <Modal onClose={busy ? undefined : () => { setAsking(null); setTyped('') }} label={t(`act.${asking}`)} className="w-full max-w-md space-y-3 rounded-lg border border-border bg-surface p-5">
          <h3 className="text-base text-text-primary">{t(`act.${asking}`)} · {name}</h3>
          <p className="text-xs text-text-muted">{t(`what.${asking}`)}</p>
          <form onSubmit={(e) => { e.preventDefault(); if (typed.trim() === name) void send({ action: asking }) }} className="space-y-3">
            <label className="block space-y-1 text-xs text-text-muted">{t('typeName', { name })}
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-sm text-text-primary" /></label>
            <div className="flex gap-2">
              <button type="submit" disabled={busy || typed.trim() !== name} className={`${BTN}border-bad/40 text-bad hover:bg-bad/10`}>{t(`act.${asking}`)}</button>
              <button type="button" disabled={busy} onClick={() => { setAsking(null); setTyped('') }} className={QUIET}>{t('cancel')}</button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  )
}
