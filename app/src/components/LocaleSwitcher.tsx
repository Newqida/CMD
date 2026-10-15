'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Check, Loader2 } from 'lucide-react'

const OPTIONS = ['en', 'ru', 'pl'] as const
type Locale = (typeof OPTIONS)[number]

export default function LocaleSwitcher() {
  const t = useTranslations('settings.language')
  const current = useLocale() as Locale
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [savedTick, setSavedTick] = useState<Locale | null>(null)

  const change = async (locale: Locale) => {
    if (locale === current) return
    try {
      const res = await fetch('/api/locale', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locale }),
      })
      if (!res.ok) return
      setSavedTick(locale)
      // router.refresh() re-reads server components (layout → getLocale → getMessages).
      startTransition(() => router.refresh())
      setTimeout(() => setSavedTick(null), 2000)
    } catch {
      // no-op — the cookie was not set, keep the current language
    }
  }

  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-border p-1 bg-background/40">
      {OPTIONS.map((loc) => {
        const isActive = current === loc
        return (
          <button
            key={loc}
            type="button"
            onClick={() => change(loc)}
            disabled={pending}
            title={t(loc)}
            className={`px-3 py-1 rounded-full text-xs font-medium transition-colors flex items-center gap-1 ${
              isActive
                ? 'bg-accent text-background'
                : 'text-text-muted hover:text-text-primary hover:bg-hover/10'
            } disabled:opacity-60`}
          >
            <span className="uppercase tracking-wider">{loc}</span>
            {savedTick === loc && <Check size={11} />}
            {pending && isActive && <Loader2 size={11} className="animate-spin" />}
          </button>
        )
      })}
    </div>
  )
}
