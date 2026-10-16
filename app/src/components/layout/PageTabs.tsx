'use client'

// Tabs between related sections that the menu groups into one item (Alerts | Logs, Wiki | Docs).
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
            className={`px-4 py-2 text-body -mb-px border-b-2 transition-colors ${active ? 'border-accent text-accent' : 'border-transparent text-text-muted hover:text-text-primary'}`}>
            {t.label}
          </Link>
        )
      })}
    </div>
  )
}
