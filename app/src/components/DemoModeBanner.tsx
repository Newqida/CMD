'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

// Public banner: when demo mode is on, a warning is shown on every page.
// Reads /api/config/demo-mode (public endpoint), polls every 30s to pick up
// a change when an admin toggles it in another tab/device.
export default function DemoModeBanner() {
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    let cancelled = false
    const fetchState = async () => {
      try {
        const res = await fetch('/api/config/demo-mode')
        const j = await res.json()
        if (!cancelled) setEnabled(!!j.enabled)
      } catch {}
    }
    fetchState()
    const t = setInterval(fetchState, 30_000)
    return () => { cancelled = true; clearInterval(t) }
  }, [])

  if (!enabled) return null

  return (
    <div className="bg-yellow-500/10 border-b border-yellow-500/30 px-4 py-1.5 text-body text-yellow-400 flex items-center justify-center gap-2">
      <AlertTriangle size={12} />
      <span>Demo mode — auth disabled. Anyone with the URL can view and modify data.</span>
    </div>
  )
}
