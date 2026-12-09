'use client'

import { useInventory } from '@/hooks/useInventory'
import { useTranslations } from 'next-intl'
import { useState, useEffect, useRef } from 'react'
import { Power, RotateCcw, ShieldAlert, Loader2, Check, X } from 'lucide-react'
import ShutdownModal, { type Stage, type LogEntry } from './ShutdownModal'

export default function HostShutdownSection() {
  const inv = useInventory()
  // what the button will do: the confirmation phrase names it, so the two can never be mixed up
  const [action, setAction] = useState<'poweroff' | 'reboot'>('poweroff')
  const PHRASE = `${action === 'reboot' ? 'REBOOT' : 'SHUTDOWN'} ${inv?.host.name ?? ''}`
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
    queueMicrotask(() => setCountdown(5))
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
  async function fire() {
    setStage('firing')
    setLogs([{ stream: 'sys', line: '→ POST /api/host/shutdown', ts: Date.now() }])

    const controller = new AbortController()
    abortStreamRef.current = controller

    try {
      const r = await fetch('/api/host/shutdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cc-danger': 'yes' },
        body: JSON.stringify({ confirm: PHRASE, action }),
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

  function reset() {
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
      <div className="bg-surface border border-red-900/40 rounded-sm divide-y divide-border">
        <div className="px-4 py-3 flex items-center justify-between">
          <span className="text-red-400 text-body inline-flex items-center gap-2">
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
            <button onClick={collapse} className="text-body text-text-muted hover:text-text-primary">
              {tu('set.collapse')}
            </button>
          )}
        </div>

        {stage !== 'closed' && (
          <div className="px-4 py-3 space-y-3">
            <div className="text-text-muted text-xs space-y-1">
              <p>{tu('set.hsP1new')}</p>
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

            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-text-muted text-xs">{tu('set.power')}</span>
              {(['poweroff', 'reboot'] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => { setAction(a); setPhrase('') }}
                  disabled={stage === 'countdown'}
                  className={`text-body px-3 py-1.5 rounded-sm border inline-flex items-center gap-2 disabled:opacity-40 ${
                    action === a ? 'bg-red-500/10 border-red-500/40 text-red-400' : 'bg-background border-border text-text-muted hover:text-text-primary'
                  }`}
                >
                  {a === 'reboot' ? <RotateCcw size={12} /> : <Power size={12} />}
                  {a === 'reboot' ? tu('set.powerReboot') : tu('set.powerOff')}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={ping}
                disabled={pingState === 'checking'}
                className="text-body px-3 py-1.5 rounded-sm bg-background border border-border hover:bg-hover/5 inline-flex items-center gap-2"
              >
                {pingState === 'checking' && <Loader2 size={12} className="animate-spin" />}
                {pingState === 'ok'       && <Check size={12} className="text-accent" />}
                {pingState === 'err'      && <X size={12} className="text-red-400" />}
                cc-ping
              </button>
              {pingMsg && (
                <span
                  className={`text-body font-mono truncate ${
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
                  className="w-full px-2 py-1.5 text-body font-mono bg-background border border-border rounded-sm focus:outline-hidden focus:border-red-500 text-text-primary disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={phrase !== PHRASE || stage === 'countdown'}
                  onClick={() => setStage('countdown')}
                  className="mt-2 text-body px-3 py-1.5 rounded-sm bg-red-500/10 border border-red-500/40 text-red-400 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-2"
                >
                  {action === 'reboot' ? <RotateCcw size={12} /> : <Power size={12} />}
                  {action === 'reboot' ? tu('set.hsArmReboot') : tu('set.hsArm')}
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

