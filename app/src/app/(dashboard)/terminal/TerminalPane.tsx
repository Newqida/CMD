'use client'

import { xtermTheme } from '@/lib/chartColors'
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Loader2, Wifi, WifiOff, Play } from 'lucide-react'

interface HostOption { alias: string; label: string; ip: string }
type ConnState = 'idle' | 'connecting' | 'open' | 'closed' | 'error'

interface Props {
  hosts: HostOption[]
}

export default function TerminalPane({ hosts }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const wsRef = useRef<WebSocket | null>(null)

  const [host, setHost] = useState(hosts[0]?.alias ?? '')
  const [state, setState] = useState<ConnState>('idle')
  const [error, setError] = useState<string | null>(null)

  // Init xterm ровно один раз при монтировании.
  useEffect(() => {
    if (!containerRef.current || termRef.current) return
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
      fontSize: 13,
      lineHeight: 1.25,
      theme: xtermTheme(),
      allowProposedApi: false,
      scrollback: 5000,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    // WebLinks: URL становятся кликабельными (Ctrl/Cmd+click открывает).
    term.loadAddon(new WebLinksAddon((event, uri) => {
      if (event.ctrlKey || event.metaKey) window.open(uri, '_blank', 'noopener')
    }))

    // Copy / paste / cut через Ctrl+Shift+C/V/X (Linux terminal convention).
    // Возвращаем false → xterm НЕ отправит эти события в pty как обычные keypress
    // (без false Ctrl+C = SIGINT в шелл, ломая copy).
    //
    // Требует HTTPS или localhost для navigator.clipboard — prod через
    // Cloudflare TLS, поэтому работает.
    //
    // Cut (Ctrl+Shift+X): в терминале нельзя реально «вырезать» уже отрисованный
    // текст. Реализовано как алиас copy (той же семантики что VSCode terminal).
    term.attachCustomKeyEventHandler(ev => {
      if (ev.type !== 'keydown') return true
      if (!(ev.ctrlKey && ev.shiftKey)) return true
      const key = ev.key.toLowerCase()
      if (key === 'c' || key === 'x') {
        const sel = term.getSelection()
        if (sel) {
          navigator.clipboard?.writeText(sel).catch(() => { /* silent */ })
        }
        return false
      }
      if (key === 'v') {
        navigator.clipboard?.readText().then(text => {
          if (!text) return
          // term.paste корректно эмулирует bracketed-paste если шелл его
          // поддерживает (bash 4+, zsh). Fallback: onData подхватит и уйдёт в WS.
          term.paste(text)
        }).catch(() => { /* clipboard access denied — silent */ })
        return false
      }
      return true
    })

    term.open(containerRef.current)
    fit.fit()
    termRef.current = term
    fitRef.current = fit

    term.writeln('\x1b[90mcc-terminal — pick a host and press Connect.\x1b[0m')

    const onResize = () => fitRef.current?.fit()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      wsRef.current?.close()
      term.dispose()
      termRef.current = null
    }
  }, [])

  // Отправка resize сообщения в WS при fit — чтобы pty на удалённой стороне
  // подстроился под новую ширину.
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
    if (!term || !host) return

    // Закрыть предыдущий WS если есть
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    term.clear()
    term.writeln(`\x1b[90mconnecting to ${host}…\x1b[0m`)
    setState('connecting')
    setError(null)

    // Cookie auth — WS отправляет NextAuth session cookie автоматически (same origin).
    // wss:// на HTTPS домене (Cloudflare + nginx), ws:// на dev.
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const url = `${proto}://${location.host}/ws/shell?host=${encodeURIComponent(host)}`
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    wsRef.current = ws

    ws.onopen = () => {
      setState('open')
      // Первичный resize сразу — pty на удалёнке узнает актуальные размеры окна
      const { cols, rows } = term
      ws.send(JSON.stringify({ type: 'resize', cols, rows }))
      // xterm.onData → отправляем в WS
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
      setError('WebSocket error — check console + cc-terminal logs')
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
                                           : <WifiOff  size={12} className="text-text-muted" />

  return (
    <div className="flex flex-col gap-3 flex-1 min-h-0">
      {/* Controls */}
      <div className="bg-surface border border-border rounded-xl p-3 flex items-center gap-3 flex-wrap">
        <select
          value={host}
          onChange={e => setHost(e.target.value)}
          disabled={state === 'open' || state === 'connecting'}
          className="bg-background border border-border rounded px-2 py-1.5 text-sm text-text-primary disabled:opacity-50"
        >
          {hosts.map(h => (
            <option key={h.alias} value={h.alias}>{h.label}</option>
          ))}
        </select>

        {state === 'open' || state === 'connecting' ? (
          <button
            type="button"
            onClick={disconnect}
            className="px-3 py-1.5 text-sm rounded border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors flex items-center gap-1.5"
          >
            <WifiOff size={13} /> Disconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={connect}
            className="px-3 py-1.5 text-sm rounded border border-accent/30 bg-accent/10 text-accent hover:bg-accent/20 transition-colors flex items-center gap-1.5 font-medium"
          >
            <Play size={13} /> Connect
          </button>
        )}

        <span className="flex items-center gap-1.5 text-xs text-text-muted">
          {stateIcon}
          <span>{state}</span>
        </span>

        {error && (
          <span className="text-xs text-red-400 ml-auto">{error}</span>
        )}
      </div>

      {/* Terminal container — фиксированная высота (dashboard main padding
          не даёт flex-1 растекаться в бесконечность через колонки). */}
      <div
        ref={containerRef}
        className="bg-background border border-border rounded-xl p-3 flex-1 min-h-[500px]"
      />
    </div>
  )
}
