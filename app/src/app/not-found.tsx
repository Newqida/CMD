import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { FileQuestion } from 'lucide-react'

// 404 for an address that matches no page — in the site's own frame, not the bare Next.js default.
export default async function NotFound() {
  const t = await getTranslations('errors')

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="w-full max-w-md flex flex-col items-center text-center gap-3">
        <FileQuestion size={32} className="text-text-muted" aria-hidden />
        <h1 className="text-text-primary text-lg font-medium">{t('notFoundTitle')}</h1>
        <p className="text-text-muted text-body">{t('notFoundHint')}</p>
        <Link
          href="/"
          className="bg-accent/10 border border-accent/30 text-accent rounded-sm px-4 py-2 text-body hover:bg-accent/20 transition-colors mt-1"
        >
          {t('home')}
        </Link>
      </div>
    </div>
  )
}
