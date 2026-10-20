'use client'

// The "i" icon with a short explanation on hover (or keyboard focus). Explanations are never written on pages
// as plain text — only through this icon. `guide` adds a link to that section of the built-in guide (/wiki/guide).
import Link from 'next/link'
import { Info } from 'lucide-react'
import { useTranslations } from 'next-intl'

export default function InfoHint({ text, align = 'left', className = '', guide }: { text: string; align?: 'left' | 'right'; className?: string; guide?: string }) {
  const t = useTranslations('ui')
  return (
    <span className={`group/hint relative inline-flex align-middle ${className}`} tabIndex={0} aria-label={text}>
      <Info size={14} className="text-text-muted group-hover/hint:text-accent group-focus/hint:text-accent transition-colors cursor-help text-xs" />
      {/* pt-2 bridges the gap so the pointer can reach the link inside */}
      <span role="tooltip" className={`absolute top-3 z-40 hidden pt-2 group-hover/hint:block group-focus-within/hint:block ${align === 'right' ? 'right-0' : 'left-0'}`}>
        <span className="block w-72 max-w-[80vw] rounded-lg border border-border bg-surface px-3 py-2 text-xs font-normal normal-case leading-relaxed text-text-muted shadow-2xl">
          {text}
          {guide && <Link href={`/wiki/guide#${guide}`} className="block mt-1.5 text-accent hover:underline">{t('more')}</Link>}
        </span>
      </span>
    </span>
  )
}
