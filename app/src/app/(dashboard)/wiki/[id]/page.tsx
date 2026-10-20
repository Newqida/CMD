import { prisma } from '@/lib/prisma'
import Link from 'next/link'
import { getLocale, getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { ArrowLeft, Tag, Calendar, Edit3 } from 'lucide-react'
import WikiContent from './WikiContent'

export const dynamic = 'force-dynamic'

const categoryColors: Record<string, string> = {
  Linux:      'text-accent border-accent/30',
  Docker:     'text-blue-400 border-blue-800',
  Proxmox:    'text-orange-400 border-orange-800',
  Networking: 'text-purple-400 border-purple-800',
  Security:   'text-red-400 border-red-800',
  ZFS:        'text-yellow-400 border-yellow-800',
}

export default async function ArticlePage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params
  const tu = await getTranslations('ui')
  const locale = await getLocale()
  const id = parseInt(params.id)
  if (isNaN(id)) notFound()

  const article = await prisma.article.findUnique({ where: { id } })
  if (!article) notFound()

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex items-center gap-3">
        <Link
          href="/wiki"
          className="flex items-center gap-1.5 text-text-muted text-xs hover:text-text-primary transition-colors"
        >
          <ArrowLeft size={14} />
          {tu('wikiBack')}
        </Link>
        <span className="text-border">/</span>
        <span className="text-text-muted text-xs truncate">{article.title}</span>
      </div>

      <div className="bg-surface border border-border rounded-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-border space-y-3">
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-text-primary text-lg font-semibold">{article.title}</h1>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href={`/wiki/${article.id}/edit`}
                className="text-xs text-text-muted hover:text-accent flex items-center gap-1 transition-colors"
              >
                <Edit3 size={12} /> {tu('edit')}
              </Link>
              <span className={`text-body px-2 py-0.5 rounded-sm border ${categoryColors[article.category] ?? 'text-text-muted border-border'}`}>
                {article.category}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs text-text-muted">
            <span className="flex items-center gap-1">
              <Calendar size={12} />
              {new Date(article.updatedAt).toLocaleDateString('ru-RU', {
                day: 'numeric', month: 'long', year: 'numeric'
              })}
            </span>
            {article.tags.length > 0 && (
              <span className="flex items-center gap-1.5">
                <Tag size={12} />
                {article.tags.map(tag => (
                  <span key={tag} className="bg-hover/5 px-1.5 py-0.5 rounded-sm">{tag}</span>
                ))}
              </span>
            )}
          </div>
        </div>

        <div className="px-6 py-6">
          <WikiContent content={article.content} />
        </div>
      </div>

      <div className="flex justify-between items-center text-xs text-text-muted">
        <Link href="/wiki" className="hover:text-text-primary transition-colors flex items-center gap-1">
          <ArrowLeft size={12} /> {tu('wiki.all')}
        </Link>
        <span>{tu('wiki.created', { d: new Date(article.createdAt).toLocaleDateString(locale) })}</span>
      </div>
    </div>
  )
}
