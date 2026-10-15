'use client'

// Вкладки между родственными разделами, которые в меню собраны в один пункт (Алерты | Логи, Вики | Доки).
import Link from 'next/link'
import { usePathname } from 'next/navigation'

export default function PageTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const path = usePathname()
  return (
    <div className="flex gap-1 border-b border-border mb-4">
      {tabs.map(t => {
        const active = path === t.href || path.startsWith(`${t.href}/`)
        return (
          <Link key={t.href} href={t.href}
            className={`px-4 py-2 text-sm -mb-px border-b-2 transition-colors ${active ? 'border-accent text-accent' : 'border-transparent text-text-muted hover:text-text-primary'}`}>
            {t.label}
          </Link>
        )
      })}
    </div>
  )
}
