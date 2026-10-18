'use client'

// The host shutdown dialog: countdown, live log of cc-shutdown, result.

import { useTranslations } from 'next-intl'
import { useEffect, useRef } from 'react'
import { ShieldAlert, Loader2, Check, X, Terminal } from 'lucide-react'
import Modal from '@/components/Modal'

// Danger zone: safe shutdown of the Proxmox host via zfs-off.
// Flow: expand → ping check → type SHUTDOWN pve → 5s countdown → trigger
//       → a modal with streamed logs (SSE) → done/error.
export type Stage = 'closed' | 'expanded' | 'confirming' | 'countdown' | 'firing' | 'done' | 'error'

export interface LogEntry {
  stream: 'sys' | 'stdout' | 'stderr'
  line:   string
  ts:     number
}

// ============================================================
// The modal is centred, the backdrop dims + blurs.
// While firing it cannot be closed (only ABORT before the countdown).
// ============================================================
export default function ShutdownModal({
  stage, countdown, logs, doneMsg, onAbort, onClose,
}: {
  stage:     Stage
  countdown: number
  logs:      LogEntry[]
  doneMsg:   string
  onAbort:   () => void
  onClose:   () => void
}) {
  const tu = useTranslations('ui')
  const logRef = useRef<HTMLDivElement>(null)

  // Autoscroll to the end on a new line. Do not interfere if the user scrolled up.
  useEffect(() => {
    const el = logRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    if (atBottom) el.scrollTop = el.scrollHeight
  }, [logs])

  const title =
    stage === 'countdown' ? tu('set.hsArming', { n: countdown })
    : stage === 'firing'  ? tu('set.hsFiring')
    : stage === 'done'    ? tu('set.hsDone')
    :                       tu('set.hsFailed')

  const titleColor =
    stage === 'done'  ? 'text-accent'
    : stage === 'error' ? 'text-red-400'
    :                     'text-red-400'

  return (
    <Modal onClose={stage === 'done' || stage === 'error' ? onClose : undefined} label={tu('msg.shutdownDialog')} backdrop="bg-black/70" className="w-full max-w-2xl bg-surface border border-red-900/60 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          {stage === 'countdown' && <ShieldAlert size={14} className="text-red-400" />}
          {stage === 'firing'   && <Loader2 size={14} className="animate-spin text-yellow-400" />}
          {stage === 'done'     && <Check size={14} className="text-accent" />}
          {stage === 'error'    && <X size={14} className="text-red-400" />}
          <span className={`text-body ${titleColor}`}>{title}</span>
          <span className="ml-auto text-xs text-text-muted font-mono">
            {stage}
          </span>
        </div>

        {stage === 'countdown' && (
          <div className="px-4 py-6 text-center space-y-3">
            <div className="text-red-400 font-mono text-4xl font-bold tabular-nums">
              {countdown}s
            </div>
            <div className="text-text-muted text-xs">
              {tu('set.hsWillSend')} <span className="font-mono">{countdown}s</span>.
              {tu('set.hsCanAbort')}
            </div>
            <button
              type="button"
              onClick={onAbort}
              className="text-body px-4 py-2 rounded bg-background border border-accent/40 text-accent hover:bg-accent/10 inline-flex items-center gap-2"
            >
              <X size={13} /> {tu('set.hsAbort')}
            </button>
          </div>
        )}

        {stage !== 'countdown' && (
          <>
            <div className="px-4 py-2 border-b border-border flex items-center gap-2 text-xs text-text-muted">
              <Terminal size={11} />
              <span>cc-shutdown</span>
              <span className="ml-auto font-mono">{tu('set.hsLines', { n: logs.length })}</span>
            </div>
            <div
              ref={logRef}
              className="max-h-[50vh] min-h-[240px] overflow-y-auto bg-background font-mono text-body leading-relaxed p-3"
            >
              {logs.length === 0 ? (
                <div className="text-text-muted italic text-xs">{tu('set.hsWaiting')}</div>
              ) : logs.map((e, i) => (
                <div key={i} className="flex gap-2">
                  <span className="text-text-muted/40 shrink-0 w-14 tabular-nums text-xs">
                    {new Date(e.ts).toLocaleTimeString('en-GB', { hour12: false })}
                  </span>
                  <span className={`shrink-0 w-14 text-body mt-0.5 ${
                    e.stream === 'stderr' ? 'text-red-400/70'
                    : e.stream === 'sys'   ? 'text-accent/70'
                    : 'text-text-muted/50'
                  }`}>
                    {e.stream}
                  </span>
                  <span className={`whitespace-pre-wrap break-all ${
                    e.stream === 'stderr' ? 'text-red-400'
                    : e.stream === 'sys'   ? 'text-accent'
                    : 'text-text-primary'
                  }`}>
                    {e.line}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

        {(stage === 'done' || stage === 'error') && (
          <div className="px-4 py-3 border-t border-border flex items-center gap-2">
            <span className={`text-body ${stage === 'done' ? 'text-accent' : 'text-red-400'} flex-1`}>
              {doneMsg}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="text-body px-3 py-1.5 rounded bg-background border border-border hover:bg-hover/5 text-text-primary"
            >
              {tu('close')}
            </button>
          </div>
        )}
      </Modal>
  )
}
