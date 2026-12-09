'use client'

// Error boundary for every page under the root layout.
// Without it a single tile that throws takes the whole document down: React unmounts the tree, the
// page goes blank and the browser shows its own crash page, with nothing to read and nowhere to go.
// Here the page says what happened, keeps the frame around it and offers a way back.

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { AlertTriangle } from 'lucide-react'

interface Props {
  error: Error & { digest?: string }
  reset: () => void
}

export default function PageError({ error, reset }: Props) {
  const t = useTranslations('errors')
  // the message helps the owner of the site read their own logs; Next.js replaces server-side messages
  // with a digest in production, so nothing internal leaks here
  const detail = error.digest ?? error.message

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="w-full max-w-md flex flex-col items-center text-center gap-3">
        <AlertTriangle size={32} className="text-yellow-400" aria-hidden />
        <h1 className="text-text-primary text-lg font-medium">{t('title')}</h1>
        <p className="text-text-muted text-body">{t('hint')}</p>
        {detail && (
          <p className="text-text-muted text-xs font-mono break-all max-w-full">{detail}</p>
        )}
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={reset}
            className="bg-accent/10 border border-accent/30 text-accent rounded-sm px-4 py-2 text-body hover:bg-accent/20 transition-colors"
          >
            {t('retry')}
          </button>
          <Link
            href="/"
            className="bg-surface border border-border text-text-muted rounded-sm px-4 py-2 text-body hover:text-text-primary transition-colors"
          >
            {t('home')}
          </Link>
        </div>
      </div>
    </div>
  )
}
