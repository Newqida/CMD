'use client'

import { xtermTheme } from '@/lib/chartColors'
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Loader2, Wifi, WifiOff, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'

/** path — what the bridge is asked for under /ws/ */
export interface TerminalWay { key: string; label: string; path: string }
type ConnState = 'idle' | 'connecting' | 'open' | 'closed' | 'error'

interface Props {
  hosts: TerminalWay[]
  /** the greeting; without it — how the machines of the terminal get here */
  intro?: string
}

export default function TerminalPane({ hosts, intro }: Props) {
  const tu = useTranslations('ui')
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const wsRef = useRef<WebSocket | null>(null)

  const [host, setHost] = useState(hosts[0]?.key ?? '')
  const [state, setState] = useState<ConnState>('idle')
  const [error, setError] = useState<string | null>(null)

  // the greeting is written once, when xterm starts
  const introRef = useRef(intro ?? tu('msg.termIntro'))

  // Init xterm exactly once on mount.
  useEffect(() => {
    if (!containerRef.current || termRef.current) return
    const term = new Terminal({
      cursorBlink: true,
      // xterm draws on a canvas: it needs the real family name next/font generated, not var(--font-jetbrains)
      fontFamily: `${getComputedStyle(document.documentElement).getPropertyValue('--font-jetbrains').trim() || '"JetBrains Mono"'}, "Fira Code", monospace`,
      fontSize: 13,
      lineHeight: 1.25,
      theme: xtermTheme(),
      allowProposedApi: false,
      scrollback: 5000,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    // WebLinks: URLs become clickable (Ctrl/Cmd+click opens).
    term.loadAddon(new WebLinksAddon((event, uri) => {
      if (event.ctrlKey || event.metaKey) window.open(uri, '_blank', 'noopener')
    }))

    // Copy / paste / cut with Ctrl+Shift+C/V/X (Linux terminal convention).
    // Returning false → xterm does NOT send these events to the pty as normal key presses
    // (without false Ctrl+C = SIGINT in the shell, which breaks copy).
    //
    // navigator.clipboard needs HTTPS or localhost — production runs behind
    // TLS, so it works.
    //
    // Cut (Ctrl+Shift+X): you cannot really "cut" already rendered text in a terminal.
    // Implemented as an alias of copy (same as the VSCode terminal).
    // ev.code is the physical key, so it works on any layout (Russian "С" is KeyC too).
    // Copy: preventDefault, otherwise Chrome opens DevTools on Ctrl+Shift+C.
    // Paste: let the browser fire its own paste event into xterm's textarea — it needs no clipboard permission.
    term.attachCustomKeyEventHandler(ev => {
      if (ev.type !== 'keydown' || !(ev.ctrlKey && ev.shiftKey)) return true
      if (ev.code === 'KeyC' || ev.code === 'KeyX') {
        ev.preventDefault()
        const sel = term.getSelection()
        if (sel) copyText(sel)
        return false
      }
      if (ev.code === 'KeyV') return false
      return true
    })

    term.open(containerRef.current)
    fit.fit()
    termRef.current = term
    fitRef.current = fit

    term.writeln(`\x1b[90m${introRef.current}\x1b[0m`)

    const onResize = () => fitRef.current?.fit()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      wsRef.current?.close()
      term.dispose()
      termRef.current = null
    }
  }, [])

  // Send a resize message to the WS on fit so the remote pty
  // adapts to the new width.
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    const disp = term.onResize(({ cols, rows }) => {
      const ws = wsRef.current
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols, rows }))
      }
    })
    return () => disp.dispose()
  }, [])

  const connect = () => {
    const term = termRef.current
    const way = hosts.find((h) => h.key === host)
    if (!term || !way) return

    // Close the previous WS if any
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    term.clear()
    term.writeln(`\x1b[90mconnecting to ${way.label}…\x1b[0m`)
    setState('connecting')
    setError(null)

    // Cookie auth — the WS sends the NextAuth session cookie automatically (same origin).
    // wss:// on an HTTPS domain, ws:// in dev.
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const url = `${proto}://${location.host}/ws/${way.path}`
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    wsRef.current = ws

    ws.onopen = () => {
      setState('open')
      // Initial resize right away — the remote pty learns the actual window size
      const { cols, rows } = term
      ws.send(JSON.stringify({ type: 'resize', cols, rows }))
      // xterm.onData → send to the WS
      const dispData = term.onData(d => {
        if (ws.readyState === WebSocket.OPEN) ws.send(d)
      })
      ws.addEventListener('close', () => dispData.dispose(), { once: true })
    }

    ws.onmessage = ev => {
      if (typeof ev.data === 'string') {
        term.write(ev.data)
      } else {
        // ArrayBuffer / Blob
        if (ev.data instanceof ArrayBuffer) {
          term.write(new Uint8Array(ev.data))
        } else if (ev.data instanceof Blob) {
          ev.data.arrayBuffer().then(buf => term.write(new Uint8Array(buf)))
        }
      }
    }

    ws.onerror = () => {
      setState('error')
      setError(tu('msg.wsErrorTerm'))
    }

    ws.onclose = ev => {
      setState('closed')
      term.writeln(`\r\n\x1b[90m[disconnected: code=${ev.code} ${ev.reason || ''}]\x1b[0m`)
      wsRef.current = null
    }
  }

  const disconnect = () => {
    wsRef.current?.close()
  }

  const stateIcon = state === 'open'       ? <Wifi     size={12} className="text-accent" />
                  : state === 'connecting' ? <Loader2  size={12} className="animate-spin text-secondary" />
                  : state === 'error'      ? <WifiOff  size={12} className="text-red-400" />
                                           : <WifiOff  size={12} className="text-text-muted text-xs" />

  return (
    <div className="flex flex-col gap-3 flex-1 min-h-0">
      {/* Controls */}
      <div className="bg-surface border border-border rounded-xl p-3 flex items-center gap-3 flex-wrap">
        <select
          value={host}
          onChange={e => setHost(e.target.value)}
          disabled={state === 'open' || state === 'connecting'}
          className="bg-background border border-border rounded-sm px-2 py-1.5 text-body text-text-primary disabled:opacity-50"
        >
          {hosts.map(h => (
            <option key={h.key} value={h.key}>{h.label}</option>
          ))}
        </select>

        {state === 'open' || state === 'connecting' ? (
          <button
            type="button"
            onClick={disconnect}
            className="px-3 py-1.5 text-body rounded-sm border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors flex items-center gap-1.5"
          >
            <WifiOff size={14} /> {tu('msg.disconnect')}
          </button>
        ) : (
          <button
            type="button"
            onClick={connect}
            className="px-3 py-1.5 text-body rounded-sm border border-accent/30 bg-accent/10 text-accent hover:bg-accent/20 transition-colors flex items-center gap-1.5"
          >
            <Play size={14} /> {tu('msg.connect')}
          </button>
        )}

        <span className="flex items-center gap-1.5 text-xs text-text-muted">
          {stateIcon}
          <span>{tu(`msg.termState.${state}`)}</span>
        </span>

        {error && (
          <span className="text-body text-red-400 ml-auto">{error}</span>
        )}
      </div>

      {/* Terminal container — fixed height (the dashboard main padding
          keeps flex-1 from growing endlessly across columns). */}
      <div
        ref={containerRef}
        className="bg-background border border-border rounded-xl p-3 flex-1 min-h-[500px]"
      />
    </div>
  )
}

/** Clipboard write with a fallback for browsers without the async clipboard API. */
function copyText(text: string): void {
  if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).catch(() => legacyCopy(text)); return }
  legacyCopy(text)
}

function legacyCopy(text: string): void {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try { document.execCommand('copy') } finally { ta.remove() }
}
