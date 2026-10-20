'use client'

import { xtermTheme } from '@/lib/chartColors'
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { Loader2, Wifi, WifiOff, Play, Pause, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'

interface Container { name: string; label: string; role: string }
type ConnState = 'idle' | 'connecting' | 'open' | 'closed' | 'error'

interface Props { containers: Container[] }

export default function LogsView({ containers }: Props) {
  const tu = useTranslations('ui')
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef      = useRef<Terminal | null>(null)
  const fitRef       = useRef<FitAddon | null>(null)
  const wsRef        = useRef<WebSocket | null>(null)

  const [target, setTarget] = useState(containers[0]?.name ?? '')
  const [tail, setTail]     = useState(200)
  const [state, setState]   = useState<ConnState>('idle')
  const [error, setError]   = useState<string | null>(null)

  // Init xterm once on mount — same pattern as in /terminal.
  useEffect(() => {
    if (!containerRef.current || termRef.current) return
    const term = new Terminal({
      cursorBlink: false,
      disableStdin: true,     // logs — read-only view
      // xterm draws on a canvas: it needs the real family name next/font generated, not var(--font-jetbrains)
      fontFamily: `${getComputedStyle(document.documentElement).getPropertyValue('--font-jetbrains').trim() || '"JetBrains Mono"'}, "Fira Code", monospace`,
      fontSize: 12,
      lineHeight: 1.35,
      theme: xtermTheme(),
      scrollback: 10000,
      convertEol: true,       // \n → \r\n automatically (for plain-text logs)
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(containerRef.current)
    fit.fit()
    termRef.current = term
    fitRef.current = fit
    term.writeln('\x1b[90mPick a container and press Tail.\x1b[0m')

    const onResize = () => fitRef.current?.fit()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      wsRef.current?.close()
      term.dispose()
      termRef.current = null
    }
  }, [])

  const connect = () => {
    const term = termRef.current
    if (!term || !target) return
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null }

    term.clear()
    term.writeln(`\x1b[90mtailing ${target} (last ${tail} lines)…\x1b[0m`)
    setState('connecting'); setError(null)

    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const url = `${proto}://${location.host}/ws/logs?container=${encodeURIComponent(target)}&tail=${tail}`
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    wsRef.current = ws

    ws.onopen = () => setState('open')
    ws.onmessage = ev => {
      if (typeof ev.data === 'string') {
        term.write(ev.data)
      } else if (ev.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(ev.data))
      } else if (ev.data instanceof Blob) {
        ev.data.arrayBuffer().then(buf => term.write(new Uint8Array(buf)))
      }
    }
    ws.onerror = () => { setState('error'); setError(tu('msg.wsError')) }
    ws.onclose = ev => {
      setState('closed')
      term.writeln(`\r\n\x1b[90m[stream closed: code=${ev.code} ${ev.reason || ''}]\x1b[0m`)
      wsRef.current = null
    }
  }

  const disconnect = () => wsRef.current?.close()
  const clear = () => termRef.current?.clear()

  const stateIcon = state === 'open'       ? <Wifi     size={12} className="text-accent" />
                  : state === 'connecting' ? <Loader2  size={12} className="animate-spin text-secondary" />
                  : state === 'error'      ? <WifiOff  size={12} className="text-red-400" />
                                           : <WifiOff  size={12} className="text-text-muted text-xs" />

  return (
    <div className="flex flex-col gap-3 flex-1 min-h-0">
      {/* Controls */}
      <div className="bg-surface border border-border rounded-xl p-3 flex items-center gap-3 flex-wrap">
        <select
          value={target}
          onChange={e => setTarget(e.target.value)}
          disabled={state === 'open' || state === 'connecting'}
          className="bg-background border border-border rounded-sm px-2 py-1.5 text-body text-text-primary disabled:opacity-50"
        >
          {containers.map(c => (
            <option key={c.name} value={c.name}>
              {c.name} — {c.label}
            </option>
          ))}
        </select>

        <label className="text-xs text-text-muted flex items-center gap-1.5">
          Tail:
          <select
            value={tail}
            onChange={e => setTail(parseInt(e.target.value, 10))}
            disabled={state === 'open' || state === 'connecting'}
            className="bg-background border border-border rounded-sm px-1.5 py-1 text-body text-text-primary disabled:opacity-50"
          >
            <option value={50}>50</option>
            <option value={200}>200</option>
            <option value={500}>500</option>
            <option value={1000}>1000</option>
            <option value={5000}>5000</option>
          </select>
        </label>

        {state === 'open' || state === 'connecting' ? (
          <button
            type="button"
            onClick={disconnect}
            className="px-3 py-1.5 text-body rounded-sm border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors flex items-center gap-1.5"
          >
            <Pause size={14} /> Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={connect}
            className="px-3 py-1.5 text-body rounded-sm border border-accent/30 bg-accent/10 text-accent hover:bg-accent/20 transition-colors flex items-center gap-1.5"
          >
            <Play size={14} /> Tail
          </button>
        )}

        <button
          type="button"
          onClick={clear}
          className="px-3 py-1.5 text-xs rounded-sm border border-border text-text-muted hover:text-text-primary hover:border-text-primary/50 transition-colors flex items-center gap-1.5"
        >
          <Trash2 size={14} /> Clear
        </button>

        <span className="flex items-center gap-1.5 text-xs text-text-muted">
          {stateIcon}
          <span>{state}</span>
        </span>

        {error && (
          <span className="text-body text-red-400 ml-auto">{error}</span>
        )}
      </div>

      <div
        ref={containerRef}
        className="bg-background border border-border rounded-xl p-3 flex-1 min-h-[500px]"
      />
    </div>
  )
}
