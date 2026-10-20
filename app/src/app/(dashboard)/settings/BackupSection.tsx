'use client'

import { useTranslations } from 'next-intl'
import InfoHint from '@/components/InfoHint'
import { useEffect, useState, useRef } from 'react'
import { useAggEntry } from '@/lib/useAggEntry'
import type { UnifiedBackup } from '@/lib/collect/collectors/normal'

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' })
}

export default function BackupSection() {
  const tu = useTranslations('ui')
  // database dumps from the normal.backups collector (store + SSE)
  const status = useAggEntry<UnifiedBackup[]>('normal.backups')
  const list = status.loading ? null : {
    backups: (Array.isArray(status.data) ? status.data : [])
      .filter((b) => b.kind === 'pg-dump')
      .map((b) => ({ name: b.name, sizeBytes: b.size, mtime: new Date(b.ctime * 1000).toISOString() })),
    error: status.error ?? undefined,
  }
  const [running, setRunning] = useState(false)
  const [output, setOutput] = useState('')
  const outputRef = useRef<HTMLPreElement>(null)

  useEffect(() => {
    if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight
  }, [output])

  async function runBackup() {
    if (running) return
    setRunning(true)
    setOutput('')
    try {
      const r = await fetch('/api/backup/run', { method: 'POST' })
      if (!r.ok || !r.body) {
        setOutput(`HTTP ${r.status}: ${await r.text()}`)
        setRunning(false)
        return
      }
      const reader = r.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        setOutput(buf)
      }
    } catch (e) {
      setOutput((prev) => prev + `\n[client error: ${String(e)}]`)
    } finally {
      setRunning(false)   // the new dump appears with the next backups collector run
    }
  }

  return (
    <section className="settings-card bg-surface border border-border rounded-xl divide-y divide-border/60">
      <div className="px-4 py-3 flex items-center justify-between gap-3">
        <h2 className="text-text-primary text-sm font-medium flex items-center gap-1.5">{tu('set.bkTitle')} <InfoHint text={tu('set.bkInfo')} /></h2>
        <button
          onClick={runBackup}
          disabled={running}
          className="text-body px-3 py-1 rounded-sm border border-accent/40 text-accent hover:bg-accent/10 disabled:opacity-50 disabled:cursor-not-allowed transition"
        >
          {running ? tu('set.bkRunning') : tu('set.bkNow')}
        </button>
      </div>

      <div className="px-4 py-3 space-y-2">
        {list === null && <p className="text-text-muted text-xs">{tu('loading')}</p>}
        {list?.error && <p className="text-red-400 text-body">{list.error}</p>}
        {list && list.backups.length === 0 && !list.error && (
          <p className="text-text-muted text-xs italic">{tu('set.bkNone')}</p>
        )}
        {list && list.backups.length > 0 && (
          <ul className="space-y-1">
            {list.backups.map((b) => (
              <li key={b.name} className="flex items-center justify-between gap-3 text-body font-mono">
                <span className="text-text-primary truncate min-w-0">{b.name}</span>
                <span className="text-text-muted text-xs whitespace-nowrap">
                  {formatSize(b.sizeBytes)} · {formatDate(b.mtime)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {output && (
        <div className="px-4 py-3">
          <p className="text-text-muted text-xs mb-2">{tu('set.bkLog')}</p>
          <pre
            ref={outputRef}
            className="bg-background border border-border rounded-sm px-3 py-2 text-body font-mono text-text-primary overflow-auto max-h-64 whitespace-pre-wrap"
          >
            {output}
          </pre>
        </div>
      )}
    </section>
  )
}
