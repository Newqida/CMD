'use client'

// "Back up now" (sidebar pill, top bar, Backups page). /api/backup/run streams the script output with
// HTTP 200 whatever happens, so success is the last line `[exit: 0]`, not the status code.
// The state returns to idle after resetMs; the timer is cleared on unmount.
import { useCallback, useEffect, useRef, useState } from 'react'

export type BackupRunState = 'idle' | 'running' | 'ok' | 'err'

export function useBackupRun(resetMs = 4000): { state: BackupRunState; output: string; run: () => Promise<void> } {
  const [state, setState] = useState<BackupRunState>('idle')
  const [output, setOutput] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const running = useRef(false)

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    setState('running'); setOutput('')
    let ok = false
    let text = ''
    try {
      const res = await fetch('/api/backup/run', { method: 'POST' })
      text = await res.text()
      ok = res.ok && /\[exit: 0\]\s*$/.test(text)
    } catch (e) {
      text = String(e)
    }
    running.current = false
    setState(ok ? 'ok' : 'err')
    setOutput(text)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { setState('idle'); setOutput('') }, resetMs)
  }, [resetMs])

  return { state, output, run }
}
