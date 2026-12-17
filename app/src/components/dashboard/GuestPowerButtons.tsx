'use client'

// Start / shut down / reboot / stop for one guest of an agent's Proxmox (POST /api/servers/<id>/guests/<vmid>).
// Every action but start asks first, naming the machine: these buttons sit in a table row, and a misclick
// on the wrong row should cost a "no", not a running service.

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Play, Power, RotateCw, Square, Loader2 } from 'lucide-react'

type Action = 'start' | 'shutdown' | 'reboot' | 'stop'

export default function GuestPowerButtons({ serverId, vmid, name, running }: {
  serverId: string; vmid: number; name: string; running: boolean
}) {
  const t = useTranslations('dashboard.guests.power')
  const [busy, setBusy] = useState<Action | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const run = async (action: Action) => {
    if (action !== 'start' && !window.confirm(t(`confirm.${action}`, { name, vmid }))) return
    setBusy(action); setMsg(null)
    try {
      const r = await fetch(`/api/servers/${encodeURIComponent(serverId)}/guests/${vmid}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
      })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      setMsg(r.ok ? { ok: true, text: t('sent') } : { ok: false, text: j.error ?? `HTTP ${r.status}` })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

  const btn = (action: Action, Icon: typeof Play, tone: string) => (
    <button type="button" disabled={busy !== null} onClick={() => void run(action)} title={t(action)} aria-label={`${t(action)} ${name}`}
      className={`p-1 rounded-md border border-border text-text-muted disabled:opacity-40 ${tone}`}>
      {busy === action ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
    </button>
  )

  return (
    <div className="flex items-center justify-end gap-1">
      {msg && <span className={`text-xs mr-1 truncate max-w-40 ${msg.ok ? 'text-accent' : 'text-bad'}`} title={msg.text}>{msg.text}</span>}
      {running ? (
        <>
          {btn('shutdown', Power, 'hover:text-warn hover:border-warn/50')}
          {btn('reboot', RotateCw, 'hover:text-accent hover:border-accent/50')}
          {btn('stop', Square, 'hover:text-bad hover:border-bad/50')}
        </>
      ) : btn('start', Play, 'hover:text-accent hover:border-accent/50')}
    </div>
  )
}
