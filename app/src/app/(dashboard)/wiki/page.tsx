import { prisma } from '@/lib/prisma'
import { allowed } from '@/components/RoleGate'
import Link from 'next/link'
import { BookOpen, Tag } from 'lucide-react'
import PageHeading from '@/components/layout/PageHeading'
import PageTabs from '@/components/layout/PageTabs'
import DeleteRowButton from '@/components/DeleteRowButton'
import { getTranslations } from 'next-intl/server'

export const dynamic = 'force-dynamic'

const categoryColors: Record<string, string> = {
  Linux:      'text-accent border-accent/30',
  Docker:     'text-blue-400 border-blue-800',
  Proxmox:    'text-orange-400 border-orange-800',
  Networking: 'text-purple-400 border-purple-800',
  Security:   'text-red-400 border-red-800',
  ZFS:        'text-yellow-400 border-yellow-800',
}

export default async function WikiPage() {
  const canEdit = await allowed('editor')   // articles are written by editors and admins
  const tu = await getTranslations('ui')
  const tn = await getTranslations('nav')
  const t = await getTranslations('pages')
  const articles = await prisma.article.findMany({
    orderBy: { updatedAt: 'desc' },
  })

  const byCategory: Record<string, typeof articles> = {}
  for (const article of articles) {
    if (!byCategory[article.category]) byCategory[article.category] = []
    byCategory[article.category].push(article)
  }

  return (
    <div className="space-y-6">
      <PageHeading flush english={t('wiki')} hint={t('hint.wiki')} guide="knowledge" kanji="記録" />
      <PageTabs tabs={[{ href: '/wiki', label: tn('wiki') }, { href: '/wiki/guide', label: tu('wiki.guide') }, { href: '/docs', label: tn('docs') }]} />
      <div className="flex items-center justify-between">
        <span className="text-text-muted text-xs">{tu('wiki.count', { n: articles.length })}</span>
        {canEdit && <Link
          href="/wiki/new"
          className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded-sm hover:bg-accent/20 transition-colors"
        >
          + {tu('wiki.newArticle')}
        </Link>}
      </div>

      {articles.length === 0 && (
        <div className="bg-surface border border-border rounded-sm p-12 text-center">
          <BookOpen size={32} className="text-text-muted mx-auto mb-3 text-xs" />
          <p className="text-text-muted text-xs">{tu('wiki.none')}</p>
          {canEdit && <Link href="/wiki/new" className="text-accent text-body hover:underline mt-2 inline-block">
            {tu('wiki.addFirst')}
          </Link>}
        </div>
      )}

      {Object.entries(byCategory).map(([category, items]) => (
        <div key={category} className="space-y-2">
          <div className="flex items-center gap-2">
            <span className={`text-body px-2 py-0.5 rounded-sm border ${categoryColors[category] ?? 'text-text-muted border-border'}`}>
              {category}
            </span>
            <span className="text-text-muted text-xs">{tu('wiki.count', { n: items.length })}</span>
          </div>

          <div className="bg-surface border border-border rounded-sm divide-y divide-border">
            {items.map(article => (
              <div
                key={article.id}
                className="flex items-center gap-4 px-4 py-3 hover:bg-hover/2 transition-colors group"
              >
                <Link
                  href={`/wiki/${article.id}`}
                  className="flex items-center gap-4 flex-1 min-w-0"
                >
                  <BookOpen size={14} className="text-text-muted shrink-0 text-xs" />
                  <span className="text-text-primary text-body flex-1 truncate">{article.title}</span>
                  {article.tags.length > 0 && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Tag size={12} className="text-text-muted text-xs" />
                      {article.tags.slice(0, 3).map(tag => (
                        <span key={tag} className="text-xs text-text-muted bg-hover/5 px-1.5 py-0.5 rounded-sm">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <span className="text-text-muted text-xs shrink-0">
                    {new Date(article.updatedAt).toLocaleDateString()}
                  </span>
                </Link>
                <DeleteRowButton
                  endpoint={`/api/articles/${article.id}`}
                  label={article.title}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}