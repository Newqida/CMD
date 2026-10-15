'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

// Публичный баннер: если demo mode включён — показываем warning на всех страницах.
// Читаем /api/config/demo-mode (публичный endpoint), поллинг 30s чтобы автоматом
// подхватить изменение когда админ toggle-ит на другой вкладке/устройстве.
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
    <div className="bg-yellow-500/10 border-b border-yellow-500/30 px-4 py-1.5 text-xs text-yellow-400 flex items-center justify-center gap-2">
      <AlertTriangle size={12} />
      <span>Demo mode — auth disabled. Anyone with the URL can view and modify data.</span>
    </div>
  )
}
