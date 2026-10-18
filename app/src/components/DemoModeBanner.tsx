'use client'

import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePolling } from '@/lib/usePolling'

// Public banner: when demo mode is on, a warning is shown on every page.
// Reads /api/config/demo-mode (public endpoint), polls every 30s to pick up
// a change when an admin toggles it in another tab/device.
export default function DemoModeBanner() {
  const tu = useTranslations('ui')
  const [enabled, setEnabled] = useState(false)

  usePolling(async (alive) => {
    const res = await fetch('/api/config/demo-mode')
    if (!res.ok) return   // keep the last known state on a server error
    const j = await res.json()
    if (alive()) setEnabled(!!j.enabled)
  }, 30_000, [])

  if (!enabled) return null

  return (
    <div className="bg-yellow-500/10 border-b border-yellow-500/30 px-4 py-1.5 text-body text-yellow-400 flex items-center justify-center gap-2">
      <AlertTriangle size={12} />
      <span>{tu('msg.demoBanner')}</span>
    </div>
  )
}
