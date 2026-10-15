'use client'

import { useInventory } from '@/hooks/useInventory'
import { useTranslations } from 'next-intl'
import { useState, useEffect, useRef } from 'react'
import { Power, ShieldAlert, Loader2, Check, X, Terminal } from 'lucide-react'

// Danger zone: safe shutdown of the Proxmox host via zfs-off.
// Flow: expand → ping check → type SHUTDOWN pve → 5s countdown → trigger
//       → a modal with streamed logs (SSE) → done/error.
type Stage = 'closed' | 'expanded' | 'confirming' | 'countdown' | 'firing' | 'done' | 'error'

interface LogEntry {
  stream: 'sys' | 'stdout' | 'stderr'
  line:   string
  ts:     number
}

export default function HostShutdownSection() {
  const inv = useInventory()
  const PHRASE = `SHUTDOWN ${inv?.host.name ?? ''}`
  const tu = useTranslations('ui')
  const [stage, setStage] = useState<Stage>('closed')
  const [pingState, setPingState] = useState<'idle' | 'ok' | 'err' | 'checking'>('idle')
  const [pingMsg, setPingMsg] = useState<string>('')
  const [phrase, setPhrase] = useState('')
  const [countdown, setCountdown] = useState(5)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [doneMsg, setDoneMsg] = useState<string>('')
  const abortTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const abortStreamRef = useRef<AbortController | null>(null)

  // Escape closes the modal once done/error (ignored while firing —
  // the request is already in flight, resetting would lose the progress).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (stage === 'done' || stage === 'error')) reset()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [stage])

  const ping = async () => {
    setPingState('checking')
    setPingMsg('')
    try {
      const r = await fetch('/api/host/shutdown', { method: 'GET' })
      const j = await r.json()
      if (j.ok) {
        setPingState('ok')
        setPingMsg(String(j.stdout ?? 'pong'))
      } else {
        setPingState('err')
        setPingMsg(String(j.stderr ?? j.error ?? 'unknown'))
      }
    } catch (e) {
      setPingState('err')
      setPingMsg((e as Error).message)
    }
  }

  useEffect(() => {
    if (stage !== 'countdown') return
    setCountdown(5)
    let n = 5
    abortTimerRef.current = setInterval(() => {
      n -= 1
      setCountdown(n)
      if (n <= 0) {
        if (abortTimerRef.current) clearInterval(abortTimerRef.current)
        fire()
      }
    }, 1000)
    return () => {
      if (abortTimerRef.current) clearInterval(abortTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage])

  const appendLog = (entry: Omit<LogEntry, 'ts'>) => {
    setLogs(prev => [...prev, { ...entry, ts: Date.now() }])
  }

  // Streams SSE from POST /api/host/shutdown. EventSource does not fit (no headers),
  // so we read the fetch response body by hand → parse `event:` / `data:` frames.
  const fire = async () => {
    setStage('firing')
    setLogs([{ stream: 'sys', line: '→ POST /api/host/shutdown', ts: Date.now() }])

    const controller = new AbortController()
    abortStreamRef.current = controller

    try {
      const r = await fetch('/api/host/shutdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cc-danger': 'yes' },
        body: JSON.stringify({ confirm: PHRASE }),
        signal: controller.signal,
      })

      if (!r.ok || !r.body) {
        // Non-stream error (400/401/500 with JSON): parse it into error.
        let msg = `HTTP ${r.status}`
        try {
          const j = await r.json()
          msg = j.error ?? j.hint ?? msg
        } catch {}
        appendLog({ stream: 'stderr', line: msg })
        setStage('error')
        setDoneMsg(msg)
        return
      }

      const reader  = r.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })

        // Parse SSE frames (separator \n\n). Inside are `event:` and `data:` lines.
        let sep
        while ((sep = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, sep)
          buf = buf.slice(sep + 2)
          let event = 'message'
          let data  = ''
          for (const line of frame.split('\n')) {
            if (line.startsWith('event: ')) event = line.slice(7).trim()
            else if (line.startsWith('data: ')) data += line.slice(6)
          }
          try {
            const parsed = JSON.parse(data)
            if (event === 'log') {
              appendLog({ stream: parsed.stream ?? 'stdout', line: String(parsed.line ?? '') })
            } else if (event === 'done') {
              if (parsed.ok) {
                setStage('done')
                setDoneMsg(String(parsed.note ?? 'Shutdown initiated'))
              } else {
                setStage('error')
                setDoneMsg(String(parsed.error ?? parsed.note ?? `exit ${parsed.code}`))
              }
            }
          } catch { /* ignore malformed frame */ }
        }
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
      appendLog({ stream: 'stderr', line: (e as Error).message })
      setStage('error')
      setDoneMsg((e as Error).message)
    }
  }

  const abort = () => {
    if (abortTimerRef.current) clearInterval(abortTimerRef.current)
    setStage('expanded')
    setPhrase('')
    setCountdown(5)
  }

  const reset = () => {
    if (abortTimerRef.current) clearInterval(abortTimerRef.current)
    abortStreamRef.current?.abort()
    setStage('closed')
    setPhrase('')
    setPingState('idle')
    setPingMsg('')
    setLogs([])
    setDoneMsg('')
  }

  const collapse = () => {
    if (stage === 'firing') return  // cannot close while streaming
    reset()
  }

  const modalOpen = stage === 'countdown' || stage === 'firing' || stage === 'done' || stage === 'error'

  return (
    <>
      <div className="bg-surface border border-red-900/40 rounded divide-y divide-border">
        <div className="px-4 py-3 flex items-center justify-between">
          <span className="text-red-400 text-xs uppercase tracking-wider inline-flex items-center gap-2">
            <ShieldAlert size={12} /> {tu('set.hsDanger')}
          </span>
          {stage === 'closed' ? (
            <button
              onClick={() => setStage('expanded')}
              className="text-xs text-text-muted hover:text-text-primary"
            >
              {tu('set.expand')}
            </button>
          ) : (
            <button onClick={collapse} className="text-xs text-text-muted hover:text-text-primary">
              {tu('set.collapse')}
            </button>
          )}
        </div>

        {stage !== 'closed' && (
          <div className="px-4 py-3 space-y-3">
            <div className="text-text-muted text-xs space-y-1">
              <p>
                {tu('set.hsP1a')} <span className="font-mono">/usr/local/bin/zfs-off</span> {tu('set.hsP1b')}
                {tu('set.hsP1c')}
              </p>
              <p>
                {tu('set.hsP2a')}<span className="font-mono">/host-shutdown-key/id_ed25519</span>)
                {tu('set.hsP2b')} <span className="font-mono">cc-host-cmd</span>.
                {tu('set.hsP2c')}
              </p>
              <p>
                <span className="font-mono text-text-primary">cc-ping</span> {tu('set.hsP3a')}
                {tu('set.hsP3b')} cc-ping, cc-shutdown{tu('set.hsP3c')}
                {tu('set.hsP3d')}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={ping}
                disabled={pingState === 'checking'}
                className="text-xs px-3 py-1.5 rounded bg-background border border-border hover:bg-hover/5 inline-flex items-center gap-2"
              >
                {pingState === 'checking' && <Loader2 size={12} className="animate-spin" />}
                {pingState === 'ok'       && <Check size={12} className="text-accent" />}
                {pingState === 'err'      && <X size={12} className="text-red-400" />}
                cc-ping
              </button>
              {pingMsg && (
                <span
                  className={`text-xs font-mono truncate ${
                    pingState === 'ok' ? 'text-text-muted' : 'text-red-400'
                  }`}
                >
                  {pingMsg}
                </span>
              )}
            </div>

            {(stage === 'expanded' || stage === 'countdown') && (
              <div className="pt-2">
                <label className="text-text-muted text-xs block mb-1">
                  {tu('set.hsTypeA')} <span className="font-mono text-red-400">{PHRASE}</span> {tu('set.hsTypeB')}
                </label>
                <input
                  type="text"
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  placeholder={PHRASE}
                  disabled={stage === 'countdown'}
                  className="w-full px-2 py-1.5 text-xs font-mono bg-background border border-border rounded focus:outline-none focus:border-red-500 text-text-primary disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={phrase !== PHRASE || stage === 'countdown'}
                  onClick={() => setStage('countdown')}
                  className="mt-2 text-xs px-3 py-1.5 rounded bg-red-500/10 border border-red-500/40 text-red-400 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-2"
                >
                  <Power size={12} /> {tu('set.hsArm')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {modalOpen && (
        <ShutdownModal
          stage={stage}
          countdown={countdown}
          logs={logs}
          doneMsg={doneMsg}
          onAbort={abort}
          onClose={reset}
        />
      )}
    </>
  )
}

// ============================================================
// The modal is centred, the backdrop dims + blurs.
// While firing it cannot be closed (only ABORT before the countdown).
// ============================================================
function ShutdownModal({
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={(e) => {
        // clicking the backdrop closes only when the stage is terminal
        if (e.target === e.currentTarget && (stage === 'done' || stage === 'error')) onClose()
      }}
    >
      <div className="w-full max-w-2xl bg-surface border border-red-900/60 rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          {stage === 'countdown' && <ShieldAlert size={14} className="text-red-400" />}
          {stage === 'firing'   && <Loader2 size={14} className="animate-spin text-yellow-400" />}
          {stage === 'done'     && <Check size={14} className="text-accent" />}
          {stage === 'error'    && <X size={14} className="text-red-400" />}
          <span className={`text-sm font-semibold ${titleColor}`}>{title}</span>
          <span className="ml-auto text-[0.6875rem] text-text-muted font-mono uppercase tracking-wider">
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
              className="text-sm px-4 py-2 rounded bg-background border border-accent/40 text-accent hover:bg-accent/10 inline-flex items-center gap-2"
            >
              <X size={13} /> {tu('set.hsAbort')}
            </button>
          </div>
        )}

        {stage !== 'countdown' && (
          <>
            <div className="px-4 py-2 border-b border-border flex items-center gap-2 text-[0.75rem] text-text-muted">
              <Terminal size={11} />
              <span>cc-shutdown</span>
              <span className="ml-auto font-mono">{tu('set.hsLines', { n: logs.length })}</span>
            </div>
            <div
              ref={logRef}
              className="max-h-[50vh] min-h-[240px] overflow-y-auto bg-background font-mono text-[0.75rem] leading-relaxed p-3"
            >
              {logs.length === 0 ? (
                <div className="text-text-muted italic">{tu('set.hsWaiting')}</div>
              ) : logs.map((e, i) => (
                <div key={i} className="flex gap-2">
                  <span className="text-text-muted/40 shrink-0 w-14 tabular-nums">
                    {new Date(e.ts).toLocaleTimeString('en-GB', { hour12: false })}
                  </span>
                  <span className={`shrink-0 w-14 uppercase text-[0.6875rem] mt-0.5 ${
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
            <span className={`text-xs ${stage === 'done' ? 'text-accent' : 'text-red-400'} flex-1`}>
              {doneMsg}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="text-xs px-3 py-1.5 rounded bg-background border border-border hover:bg-hover/5 text-text-primary"
            >
              {tu('close')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
