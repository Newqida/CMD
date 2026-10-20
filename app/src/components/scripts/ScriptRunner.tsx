'use client'

import { useTranslations } from 'next-intl'
import { useState, useRef } from 'react'
import { Play, Square, ChevronDown, ChevronUp } from 'lucide-react'

interface Props {
  scriptId: number
  language: string
}

export default function ScriptRunner({ scriptId, language }: Props) {
  const tu = useTranslations('ui')
  const [running, setRunning] = useState(false)
  const [output, setOutput] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const run = async () => {
    abortRef.current = new AbortController()
    setRunning(true)
    setOutput('')
    setExpanded(true)

    try {
      const res = await fetch('/api/scripts/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scriptId }),
        signal: abortRef.current.signal,
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }))
        setOutput(`[error: ${err.error ?? res.statusText}]`)
        return
      }

      const reader = res.body?.getReader()
      if (!reader) return
      const dec = new TextDecoder()

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        setOutput(prev => (prev ?? '') + dec.decode(value, { stream: true }))
      }
    } catch (e: unknown) {
      if (e instanceof Error && e.name !== 'AbortError') {
        setOutput(prev => (prev ?? '') + `\n[error: ${e.message}]`)
      }
    } finally {
      setRunning(false)
      abortRef.current = null
    }
  }

  const stop = () => {
    abortRef.current?.abort()
    setRunning(false)
  }

  if (language !== 'bash' && language !== 'sh') return null

  return (
    <div className="border-t border-border">
      <div className="px-4 py-2 flex items-center gap-2">
        {running ? (
          <button
            onClick={stop}
            className="flex items-center gap-1.5 px-2.5 py-1 text-body rounded-sm border border-red-800 text-red-400 hover:bg-red-400/10 transition-colors"
          >
            <Square size={12} />
            {tu('scr.stop')}
          </button>
        ) : (
          <button
            onClick={run}
            className="flex items-center gap-1.5 px-2.5 py-1 text-body rounded-sm border border-accent/30 text-accent hover:bg-accent/10 transition-colors"
          >
            <Play size={12} />
            {tu('scr.run')}
          </button>
        )}

        {running && (
          <span className="flex items-center gap-1 text-xs text-text-muted">
            <span className="w-1.5 h-1.5 rounded-full bg-accent motion-safe:animate-pulse inline-block" />
            {tu('scr.running')}
          </span>
        )}

        {output !== null && !running && (
          <button
            onClick={() => setExpanded(v => !v)}
            className="ml-auto flex items-center gap-1 text-xs text-text-muted hover:text-text-primary transition-colors"
          >
            {tu('output')}
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}
      </div>

      {output !== null && expanded && (
        <div className="border-t border-border bg-black/40">
          <pre className="px-4 py-3 text-body font-mono text-green-400 overflow-x-auto max-h-64 whitespace-pre-wrap wrap-break-word">
            {output || ' '}
          </pre>
        </div>
      )}
    </div>
  )
}
