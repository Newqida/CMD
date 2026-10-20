'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { PlayCircle, StopCircle, Workflow, AlertTriangle, Loader2, RefreshCw } from 'lucide-react'

interface Playbook { name: string; title: string; description: string }
interface StreamLine { kind: 'stdout' | 'stderr' | 'meta'; line: string }

// The Ansible playbooks section on the /scripts page. It used to be a separate
// /ansible page, but it is the same kind of thing — "run something, watch the log",
// so it was merged into Scripts.
export default function AnsiblePlaybooks({ canRun = false }: { canRun?: boolean }) {
  const tu = useTranslations('ui')
  const [playbooks, setPlaybooks] = useState<Playbook[]>([])
  const [loading,   setLoading]   = useState(true)
  const [err,       setErr]       = useState<string | null>(null)

  const [running,   setRunning]   = useState<string | null>(null)
  const [lines,     setLines]     = useState<StreamLine[]>([])
  const abortRef = useRef<AbortController | null>(null)
  const logRef   = useRef<HTMLDivElement | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/ansible/playbooks')
      if (res.status === 403) {
        setErr(tu('adminOnly'))
        setPlaybooks([])
        return
      }
      if (!res.ok) throw new Error(String(res.status))
      const j = await res.json()
      setPlaybooks(j.playbooks ?? [])
      setErr(null)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { queueMicrotask(() => { void load() }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Log auto-scroll.
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [lines])

  const run = async (name: string) => {
    setRunning(name)
    setLines([])
    const abort = new AbortController()
    abortRef.current = abort
    try {
      const res = await fetch(`/api/ansible/run?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        signal: abort.signal,
      })
      if (!res.body) throw new Error('no body')
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        // SSE frames: data: {json}\n\n
        const frames = buf.split('\n\n')
        buf = frames.pop() ?? ''
        for (const frame of frames) {
          const dataLine = frame.split('\n').find(l => l.startsWith('data: '))
          if (!dataLine) continue
          try {
            const parsed = JSON.parse(dataLine.slice(6)) as StreamLine
            setLines(prev => [...prev, parsed])
          } catch { /* skip malformed */ }
        }
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setLines(prev => [...prev, { kind: 'stderr', line: `client: ${(e as Error).message}` }])
      }
    } finally {
      setRunning(null)
      abortRef.current = null
    }
  }

  const cancel = () => {
    abortRef.current?.abort()
    setRunning(null)
  }

  if (loading) return <div className="text-text-muted text-xs">{tu('scr.loadingPb')}</div>

  if (err) {
    return (
      <div className="bg-surface border border-yellow-400/40 rounded-xl p-4 flex items-center gap-2 text-body text-yellow-400">
        <AlertTriangle size={14} /> {err}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Workflow size={14} className="text-accent" />
        <span className="text-text-primary text-sm font-medium">{tu('scr.playbooks')}</span>
        <span className="text-text-muted text-xs">{playbooks.length}</span>
        <button
          type="button"
          onClick={load}
          className="text-xs text-text-muted hover:text-text-primary flex items-center gap-1"
        >
          <RefreshCw size={12} /> {tu('scr.refresh')}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {playbooks.map(p => (
          <div key={p.name} className="bg-surface border border-border rounded-sm p-4 space-y-2">
            <div className="flex items-center gap-2">
              <Workflow size={12} className="text-text-muted shrink-0 text-xs" />
              <span className="text-text-primary text-body flex-1 truncate" title={p.title}>{p.title}</span>
              <span className="text-text-muted text-xs font-mono">{p.name}.yml</span>
            </div>
            {p.description && (
              <p className="text-text-muted text-xs">{p.description}</p>
            )}
            {canRun && <div className="flex justify-end pt-2 border-t border-border/40">
              {running === p.name ? (
                <button
                  type="button"
                  onClick={cancel}
                  className="text-body px-3 py-1.5 rounded-sm border border-red-400/40 bg-red-400/10 text-red-400 hover:bg-red-400/20 transition-colors flex items-center gap-1"
                >
                  <StopCircle size={12} /> {tu('scr.cancel')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => run(p.name)}
                  disabled={running !== null}
                  className="text-body px-3 py-1.5 rounded-sm border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 disabled:opacity-30 transition-colors flex items-center gap-1"
                >
                  <PlayCircle size={12} /> {tu('scr.runLc')}
                </button>
              )}
            </div>}
          </div>
        ))}
      </div>

      {lines.length > 0 && (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-text-primary text-body">{tu('output')}</span>
            {running && <Loader2 size={12} className="text-accent animate-spin" />}
          </div>
          <div
            ref={logRef}
            className="bg-black/50 border border-border rounded-sm p-3 text-body font-mono whitespace-pre-wrap overflow-auto max-h-[500px]"
          >
            {lines.map((l, i) => (
              <div
                key={i}
                className={
                  l.kind === 'stderr' ? 'text-red-400' :
                  l.kind === 'meta'   ? 'text-accent'  :
                                        'text-text-primary'
                }
              >
                {l.line}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
