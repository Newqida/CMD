'use client'

// The guide, laid out like a documentation site: the section tree with a search on the left, the article in
// the middle with its path, "previous / next" at the bottom, and "on this page" on the right. Without a hash
// it opens on a start page of cards, one a top section. The section is kept in the URL hash (#inventory-rack)
// so page hints can link straight to it. A section whose text is a list of "**question** — answer" lines (the
// FAQ) is shown as questions that open, not as one long list.
import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronRight, ChevronLeft, Search, BookOpen, HelpCircle } from 'lucide-react'
import WikiContent from '../[id]/WikiContent'
import type { GuideNode } from '@/content/guide/types'

const flatten = (nodes: GuideNode[]): GuideNode[] => nodes.flatMap((n) => [n, ...flatten(n.children ?? [])])
const FAQ_LINE = /^- \*\*(.+?)\*\*\s*[—–-]\s*(.+)$/
/** "- **q** — a" lines, when every line of the text is one; otherwise null */
function asFaq(md: string): { q: string; a: string }[] | null {
  const lines = md.split('\n').filter((l) => l.trim())
  const items = lines.map((l) => FAQ_LINE.exec(l.trim()))
  return items.length > 1 && items.every(Boolean) ? items.map((m) => ({ q: m![1], a: m![2] })) : null
}
const plain = (md: string) => md.replace(/[`*_#>]/g, '').toLowerCase()
/** the first sentence, for a card */
const lead = (md: string) => { const s = md.replace(/[`*_#>]/g, '').split('\n').find((l) => l.trim()) ?? ''; const i = s.search(/[.:](\s|$)/); return i > 0 ? s.slice(0, i + 1) : s }

export default function GuideView({ nodes, treeLabel }: { nodes: GuideNode[]; treeLabel: string }) {
  const t = useTranslations('ui.wiki.docs')
  const all = useMemo(() => flatten(nodes), [nodes])
  const [id, setId] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    const sync = () => { setId(decodeURIComponent(window.location.hash.slice(1))); window.scrollTo({ top: 0 }) }
    sync()
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  const current = all.find((n) => n.id === id) ?? null
  const parentOf = (x: string) => nodes.find((n) => n.children?.some((c) => c.id === x))
  const idx = current ? all.indexOf(current) : -1
  const prev = idx > 0 ? all[idx - 1] : null
  const next = idx >= 0 && idx < all.length - 1 ? all[idx + 1] : current ? null : all[0]

  const needle = q.trim().toLowerCase()
  const hits = needle ? all.filter((n) => n.title.toLowerCase().includes(needle) || plain(n.md).includes(needle)) : null

  const item = (n: GuideNode, depth: number) => {
    const active = n.id === current?.id
    const open = active || n.children?.some((c) => c.id === current?.id)
    return (
      <li key={n.id}>
        <a href={`#${n.id}`} aria-current={active ? 'page' : undefined}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm transition-colors border-l-2 ${active ? 'border-accent bg-accent/10 text-accent' : 'border-transparent text-text-secondary hover:text-text-primary hover:bg-hover/5'}`}
          style={{ paddingLeft: 8 + depth * 14 }}>
          {n.children ? <ChevronRight size={13} className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} /> : <span className="w-[13px] shrink-0" />}
          <span className="truncate">{n.title}</span>
        </a>
        {n.children && open && <ul className="mt-0.5">{n.children.map((c) => item(c, depth + 1))}</ul>}
      </li>
    )
  }

  const faq = current ? asFaq(current.md) : null
  const parent = current ? parentOf(current.id) : undefined

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)_200px] gap-6">
      {/* left: search and the tree */}
      <nav aria-label={treeLabel} className="self-start lg:sticky lg:top-4 space-y-3">
        <label className="flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 focus-within:border-accent/50">
          <Search size={14} className="text-text-muted shrink-0" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')}
            className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none" />
        </label>
        {hits ? (
          <ul className="space-y-0.5">
            {hits.length === 0 && <li className="px-2 text-xs text-text-muted">{t('noResults')}</li>}
            {hits.map((n) => (
              <li key={n.id}><a href={`#${n.id}`} onClick={() => setQ('')} className="block rounded-md px-2 py-1.5 text-sm text-text-secondary hover:text-accent hover:bg-hover/5">
                {n.title}{parentOf(n.id) && <span className="block text-xs text-text-muted">{parentOf(n.id)?.title}</span>}
              </a></li>
            ))}
          </ul>
        ) : (
          <ul className="space-y-0.5">
            <li><a href="#" onClick={(e) => { e.preventDefault(); history.replaceState(null, '', location.pathname); setId('') }}
              className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm border-l-2 ${current ? 'border-transparent text-text-secondary hover:text-text-primary hover:bg-hover/5' : 'border-accent bg-accent/10 text-accent'}`}>
              <BookOpen size={13} />{t('home')}
            </a></li>
            {nodes.map((n) => item(n, 0))}
          </ul>
        )}
      </nav>

      {/* middle: the start page or the article */}
      <main className="min-w-0">
        {!current ? (
          <div>
            <h2 className="text-xl text-text-primary font-medium">{t('welcome')}</h2>
            <p className="mt-1 text-sm text-text-muted max-w-2xl">{t('welcomeLead')}</p>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {nodes.map((n) => (
                <li key={n.id}>
                  <a href={`#${n.id}`} className="group block h-full rounded-xl border border-border bg-surface p-4 hover:border-accent/50 transition-colors">
                    <span className="flex items-center gap-2 text-sm text-text-primary font-medium group-hover:text-accent">
                      {n.id === 'faq' ? <HelpCircle size={15} /> : <BookOpen size={15} />}{n.title}
                    </span>
                    <span className="mt-1 block text-xs text-text-muted line-clamp-2">{lead(n.md)}</span>
                    {n.children && <span className="mt-2 block text-xs text-text-muted">{t('articles', { n: n.children.length })}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <article>
            <ol className="flex flex-wrap items-center gap-1 text-xs text-text-muted mb-2" aria-label={t('path')}>
              <li><a href="#" onClick={(e) => { e.preventDefault(); history.replaceState(null, '', location.pathname); setId('') }} className="hover:text-accent">{t('home')}</a></li>
              {parent && <><ChevronRight size={11} /><li><a href={`#${parent.id}`} className="hover:text-accent">{parent.title}</a></li></>}
              <ChevronRight size={11} /><li className="text-text-secondary">{current.title}</li>
            </ol>
            <h2 className="text-xl text-text-primary font-medium mb-4">{current.title}</h2>
            {faq ? (
              <div className="divide-y divide-border rounded-xl border border-border bg-surface">
                {faq.map((f, i) => (
                  <details key={i} className="group px-4 py-3">
                    <summary className="flex cursor-pointer list-none items-center gap-2 text-sm text-text-primary">
                      <ChevronRight size={14} className="shrink-0 text-text-muted transition-transform group-open:rotate-90" />{f.q}
                    </summary>
                    <div className="mt-2 pl-6"><WikiContent content={f.a} /></div>
                  </details>
                ))}
              </div>
            ) : <WikiContent content={current.md} />}
            {current.children && (
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {current.children.map((c) => (
                  <li key={c.id}><a href={`#${c.id}`} className="block h-full rounded-lg border border-border bg-surface p-3 hover:border-accent/50">
                    <span className="block text-sm text-text-primary">{c.title}</span>
                    <span className="mt-0.5 block text-xs text-text-muted line-clamp-2">{lead(c.md)}</span>
                  </a></li>
                ))}
              </ul>
            )}
          </article>
        )}
        {/* previous / next, as a documentation site ends a page */}
        <div className="mt-8 grid grid-cols-2 gap-3 border-t border-border pt-4">
          <div>{prev && <a href={`#${prev.id}`} className="block rounded-lg border border-border p-3 hover:border-accent/50">
            <span className="flex items-center gap-1 text-xs text-text-muted"><ChevronLeft size={12} />{t('prev')}</span>
            <span className="block text-sm text-text-primary truncate">{prev.title}</span></a>}</div>
          <div>{next && <a href={`#${next.id}`} className="block rounded-lg border border-border p-3 text-right hover:border-accent/50">
            <span className="flex items-center justify-end gap-1 text-xs text-text-muted">{t('next')}<ChevronRight size={12} /></span>
            <span className="block text-sm text-text-primary truncate">{next.title}</span></a>}</div>
        </div>
      </main>

      {/* right: what this page holds */}
      <aside className="hidden xl:block self-start sticky top-4 text-xs">
        {current && (current.children || faq) && (
          <>
            <p className="mb-2 text-text-muted uppercase tracking-wide">{t('onThisPage')}</p>
            <ul className="space-y-1.5 border-l border-border">
              {current.children?.map((c) => <li key={c.id}><a href={`#${c.id}`} className="block -ml-px border-l border-transparent pl-3 text-text-secondary hover:text-accent hover:border-accent">{c.title}</a></li>)}
              {faq?.map((f, i) => <li key={i} className="pl-3 text-text-secondary line-clamp-2">{f.q}</li>)}
            </ul>
          </>
        )}
      </aside>
    </div>
  )
}
