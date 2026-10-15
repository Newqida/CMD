'use client'

import { useTranslations } from 'next-intl'
import { useState, useTransition, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Play, Power, RotateCw, Loader2, AlertTriangle, X, Trash2 } from 'lucide-react'

type Action = 'start' | 'shutdown' | 'reboot'

interface Props {
  vmid: number
  hostname: string
  status: string
  blocked?: boolean
  /** large buttons with captions — for the CT/VM page */
  labeled?: boolean
}

const ACTION_META: Record<
  Action,
  { title: string; verb: string; description: string; confirmLabel: string; tone: 'danger' | 'warn' | 'info' }
> = {
  start: {
    title: 'Start',
    verb: 'start',
    description: 'Boot this container/VM.',
    confirmLabel: 'Start',
    tone: 'info',
  },
  shutdown: {
    title: 'Shutdown',
    verb: 'shut down',
    description:
      'Gracefully shuts down the guest OS. Services running inside become unavailable until restarted.',
    confirmLabel: 'Shutdown',
    tone: 'warn',
  },
  reboot: {
    title: 'Reboot',
    verb: 'reboot',
    description:
      'Restarts the guest OS. Services become briefly unavailable during the reboot.',
    confirmLabel: 'Reboot',
    tone: 'danger',
  },
}

const TONE_BTN: Record<'danger' | 'warn' | 'info', string> = {
  danger: 'bg-red-500/20 text-red-400 border-red-500/40 hover:bg-red-500/30',
  warn:   'bg-yellow-500/20 text-yellow-400 border-yellow-500/40 hover:bg-yellow-500/30',
  info:   'bg-accent/20 text-accent border-accent/40 hover:bg-accent/30',
}
const TONE_ICON: Record<'danger' | 'warn' | 'info', string> = {
  danger: 'text-red-400',
  warn:   'text-yellow-400',
  info:   'text-accent',
}

export default function PowerActions({ vmid, hostname, status, blocked, labeled }: Props) {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [busy, setBusy] = useState<Action | null>(null)
  const [pendingAction, setPendingAction] = useState<Action | null>(null)
  const [pendingDestroy, setPendingDestroy] = useState(false)
  const [destroyBusy, setDestroyBusy] = useState(false)
  const [, startTransition] = useTransition()

  const ask = (action: Action) => {
    if (action === 'start') {
      void run(action)
      return
    }
    setPendingAction(action)
  }

  const run = async (action: Action) => {
    setPendingAction(null)
    setBusy(action)
    try {
      const res = await fetch(`/api/proxmox/vms/${vmid}/action`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        alert(`Failed: ${j.error ?? res.statusText}`)
        return
      }
      startTransition(() => router.refresh())
    } catch (e) {
      alert(`Network error: ${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (!pendingAction) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingAction(null)
      if (e.key === 'Enter') void run(pendingAction)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAction])

  if (blocked) {
    return <span className="text-text-muted text-xs italic">{tu('pw.locked')}</span>
  }

  const running = status === 'running'
  const disabled = busy !== null
  const btn = labeled
    ? 'flex items-center justify-center gap-2 rounded-lg border border-border bg-background/40 px-3 py-2 text-xs font-medium hover:border-current hover:bg-hover/5 disabled:opacity-30 disabled:cursor-not-allowed transition-colors'
    : 'p-1.5 rounded hover:bg-hover/5 disabled:opacity-30 disabled:cursor-not-allowed transition-colors'

  const stop = (e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
  }

  return (
    <>
      <div className={labeled ? 'grid grid-cols-2 gap-2 relative z-10' : 'flex items-center gap-1 relative z-10'} onClick={stop}>
        {running ? (
          <>
            <button
              type="button"
              onClick={() => ask('shutdown')}
              disabled={disabled}
              title={tu('pw.shutdown')}
              className={`${btn} text-yellow-400`}
            >
              {busy === 'shutdown' ? <Loader2 size={14} className="animate-spin" /> : <Power size={14} />}
              {labeled && <span>{tu('pw.l.shutdown')}</span>}
            </button>
            <button
              type="button"
              onClick={() => ask('reboot')}
              disabled={disabled}
              title={tu('pw.reboot')}
              className={`${btn} text-blue-400`}
            >
              {busy === 'reboot' ? <Loader2 size={14} className="animate-spin" /> : <RotateCw size={14} />}
              {labeled && <span>{tu('pw.l.reboot')}</span>}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => ask('start')}
              disabled={disabled || destroyBusy}
              title={tu('pw.start')}
              className={`${btn} text-accent`}
            >
              {busy === 'start' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              {labeled && <span>{tu('pw.l.start')}</span>}
            </button>
            {/* Destroy — only for stopped CTs/VMs, admin-only on the backend, UI-safe here. */}
            <button
              type="button"
              onClick={() => setPendingDestroy(true)}
              disabled={disabled || destroyBusy}
              title={tu('pw.destroy')}
              className={`${btn} text-red-400 hover:bg-red-500/10`}
            >
              {destroyBusy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
              {labeled && <span>{tu('pw.l.destroy')}</span>}
            </button>
          </>
        )}
      </div>

      {pendingAction && (
        <ConfirmModal
          action={pendingAction}
          vmid={vmid}
          hostname={hostname}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => void run(pendingAction)}
        />
      )}

      {pendingDestroy && (
        <DestroyModal
          vmid={vmid}
          hostname={hostname}
          onCancel={() => setPendingDestroy(false)}
          onConfirm={async () => {
            setPendingDestroy(false)
            setDestroyBusy(true)
            try {
              const res = await fetch(`/api/proxmox/vms/${vmid}/destroy`, {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-cc-danger':   'yes',
                },
                body: JSON.stringify({ confirm: `DESTROY ${vmid}` }),
              })
              const j = await res.json().catch(() => ({}))
              if (!res.ok) {
                alert(tu('pw.destroyFailed', { e: j.error ?? res.statusText }))
                return
              }
              startTransition(() => router.refresh())
            } catch (e) {
              alert(`Network error: ${(e as Error).message}`)
            } finally {
              setDestroyBusy(false)
            }
          }}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// DestroyModal — the most dangerous action. Requires TYPING `DESTROY <vmid>` by hand
// (paste is blocked). Enter does nothing — only a click, so the user is fully aware.
// ---------------------------------------------------------------------------

interface DestroyProps {
  vmid: number
  hostname: string
  onCancel: () => void
  onConfirm: () => void
}

function DestroyModal({ vmid, hostname, onCancel, onConfirm }: DestroyProps) {
  const tu = useTranslations('ui')
  const [phrase, setPhrase] = useState('')
  const expected = `DESTROY ${vmid}`
  const matches = phrase === expected

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        className="bg-surface border border-red-500/40 rounded-lg shadow-2xl w-full max-w-md mx-4 overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-3">
            <AlertTriangle size={20} className="text-red-400" />
            <h3 className="text-text-primary font-medium">
              {tu('pw.l.destroy')} <span className="text-text-muted font-mono text-sm">{hostname}</span>?
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-text-muted hover:text-text-primary transition-colors"
            aria-label={tu('close')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 text-sm">
          <p className="text-red-400 text-xs font-medium">{tu('pw.destroyWarn')}</p>
          <div className="bg-background border border-border rounded px-3 py-2 font-mono text-xs text-text-muted flex justify-between">
            <span>VMID</span>
            <span className="text-text-primary">{vmid}</span>
          </div>
          <div className="bg-background border border-border rounded px-3 py-2 font-mono text-xs text-text-muted flex justify-between">
            <span>Hostname</span>
            <span className="text-text-primary">{hostname}</span>
          </div>

          <label className="block">
            <span className="text-text-muted text-xs">{tu('pw.typeToConfirm')} <span className="font-mono text-red-400">{expected}</span>:</span>
            <input
              type="text"
              value={phrase}
              onChange={e => setPhrase(e.target.value)}
              onPaste={e => e.preventDefault()}
              autoFocus
              placeholder={expected}
              className="w-full mt-1 bg-background border border-border rounded px-3 py-2 text-sm text-text-primary font-mono focus:outline-none focus:border-red-500/50"
              aria-label={tu('pw.confirmPhrase')}
            />
          </label>
        </div>

        <div className="px-5 py-3 border-t border-border flex items-center justify-end gap-2 bg-background/40">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-1.5 text-sm rounded border border-border text-text-primary hover:bg-hover/5 transition-colors"
          >
            {tu('cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!matches}
            className="px-4 py-1.5 text-sm rounded border font-medium transition-colors bg-red-500/20 text-red-400 border-red-500/40 hover:bg-red-500/30 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            {tu('pw.l.destroy')}
          </button>
        </div>
      </div>
    </div>
  )
}

interface ModalProps {
  action: Action
  vmid: number
  hostname: string
  onCancel: () => void
  onConfirm: () => void
}

function ConfirmModal({ action, vmid, hostname, onCancel, onConfirm }: ModalProps) {
  const tu = useTranslations('ui')
  const meta = ACTION_META[action]
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        className="bg-surface border border-border rounded-lg shadow-2xl w-full max-w-md mx-4 overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-3">
            <AlertTriangle size={20} className={TONE_ICON[meta.tone]} />
            <h3 className="text-text-primary font-medium">
              {tu(`pw.l.${action}`)} <span className="text-text-muted font-mono text-sm">{hostname}</span>?
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-text-muted hover:text-text-primary transition-colors"
            aria-label={tu('close')}
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 text-sm">
          <p className="text-text-primary">{tu(`pw.desc.${action}`)}</p>
          <div className="bg-background border border-border rounded px-3 py-2 font-mono text-xs text-text-muted flex justify-between">
            <span>VMID</span>
            <span className="text-text-primary">{vmid}</span>
          </div>
          <div className="bg-background border border-border rounded px-3 py-2 font-mono text-xs text-text-muted flex justify-between">
            <span>Hostname</span>
            <span className="text-text-primary">{hostname}</span>
          </div>
          <div className="bg-background border border-border rounded px-3 py-2 font-mono text-xs text-text-muted flex justify-between">
            <span>{tu('action')}</span>
            <span className={TONE_ICON[meta.tone]}>{action}</span>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-border flex items-center justify-end gap-2 bg-background/40">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-1.5 text-sm rounded border border-border text-text-primary hover:bg-hover/5 transition-colors"
          >
            {tu('cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            autoFocus
            className={`px-4 py-1.5 text-sm rounded border font-medium transition-colors ${TONE_BTN[meta.tone]}`}
          >
            {tu(`pw.l.${action}`)}
          </button>
        </div>
      </div>
    </div>
  )
}
