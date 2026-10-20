'use client'

// The guide: a tree of sections on the left, the chosen article on the right. The section is kept in the URL hash
// (#inventory-rack) so page hints can link straight to it.
import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import WikiContent from '../[id]/WikiContent'
import type { GuideNode } from '@/content/guide/types'

const flatten = (nodes: GuideNode[]): GuideNode[] => nodes.flatMap((n) => [n, ...flatten(n.children ?? [])])

export default function GuideView({ nodes, treeLabel }: { nodes: GuideNode[]; treeLabel: string }) {
  const all = flatten(nodes)
  const [id, setId] = useState(nodes[0]?.id ?? '')

  useEffect(() => {
    const sync = () => { const h = decodeURIComponent(window.location.hash.slice(1)); if (h) setId(h) }
    sync()
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  const current = all.find((n) => n.id === id) ?? nodes[0]
  const parentOf = (x: string) => nodes.find((n) => n.children?.some((c) => c.id === x))

  const item = (n: GuideNode, depth: number) => {
    const active = n.id === current?.id
    const open = active || n.children?.some((c) => c.id === current?.id)
    return (
      <li key={n.id}>
        <a href={`#${n.id}`} aria-current={active ? 'page' : undefined}
          className={`flex items-center gap-1.5 rounded-sm px-2 py-1.5 text-xs transition-colors ${active ? 'bg-accent/10 text-accent' : 'text-text-primary hover:bg-hover/5'}`}
          style={{ paddingLeft: 8 + depth * 14 }}>
          {n.children ? <ChevronRight size={12} className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} /> : <span className="w-3 shrink-0" />}
          {n.title}
        </a>
        {n.children && open && <ul>{n.children.map((c) => item(c, depth + 1))}</ul>}
      </li>
    )
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4">
      <nav aria-label={treeLabel} className="bg-surface border border-border rounded-lg p-2 self-start lg:sticky lg:top-4">
        <ul className="space-y-0.5">{nodes.map((n) => item(n, 0))}</ul>
      </nav>
      {current && (
        <article className="bg-surface border border-border rounded-lg p-4 sm:p-5 min-w-0">
          {parentOf(current.id) && <p className="text-xs text-text-muted mb-1">{parentOf(current.id)?.title}</p>}
          <h2 className="text-base text-text-primary mb-3">{current.title}</h2>
          <WikiContent content={current.md} />
          {current.children && (
            <ul className="mt-4 flex flex-wrap gap-2">
              {current.children.map((c) => <li key={c.id}><a href={`#${c.id}`} className="inline-block px-2.5 py-1 rounded-sm border border-border text-xs text-text-muted hover:text-accent hover:border-accent/40">{c.title} →</a></li>)}
            </ul>
          )}
        </article>
      )}
    </div>
  )
}
