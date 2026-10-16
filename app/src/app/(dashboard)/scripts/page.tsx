import { prisma } from '@/lib/prisma'
import { Terminal, Tag, Pencil } from 'lucide-react'
import CopyButton from '@/components/scripts/CopyButton'
import ScriptRunner from '@/components/scripts/ScriptRunner'
import CodeBlock from '@/components/scripts/CodeBlock'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import DeleteRowButton from '@/components/DeleteRowButton'
import AnsiblePlaybooks from '@/components/scripts/AnsiblePlaybooks'

export const dynamic = 'force-dynamic'

const langColors: Record<string, string> = {
  bash:   'text-accent border-accent/30',
  python: 'text-blue-400 border-blue-800',
  yaml:   'text-purple-400 border-purple-800',
}

export default async function ScriptsPage() {
  const tu = await getTranslations('ui')
  const t = await getTranslations('pages')
  const scripts = await prisma.script.findMany({
    orderBy: { updatedAt: 'desc' },
  })

  return (
    <div className="space-y-6">
      <PageHeading english={t('scripts')} hint={t('hint.scripts')} kanji="記述" />

      {/* Ansible playbooks (top section) — source: /app/ansible/playbooks/*.yml */}
      <AnsiblePlaybooks />

      <div className="flex items-center justify-between border-t border-border pt-4">
        <span className="text-text-primary text-body">{tu('scr.custom')} <span className="text-text-muted font-normal text-xs">· {scripts.length}</span></span>
        <a
          href="/scripts/new"
          className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded hover:bg-accent/20 transition-colors"
        >
          + New Script
        </a>
      </div>

      {scripts.length === 0 && (
        <div className="bg-surface border border-border rounded p-12 text-center">
          <Terminal size={32} className="text-text-muted mx-auto mb-3 text-xs" />
          <p className="text-text-muted text-xs">{tu('scr.none')}</p>
          <a href="/scripts/new" className="text-accent text-body hover:underline mt-2 inline-block">
            {tu('scr.addFirst')}
          </a>
        </div>
      )}

      <div className="space-y-3">
        {scripts.map(script => (
          <div key={script.id} className="bg-surface border border-border rounded overflow-hidden">
            <div className="px-4 py-3 flex items-center gap-3 border-b border-border">
              <Terminal size={14} className="text-text-muted text-xs" />
              <span className="text-text-primary text-body flex-1">{script.title}</span>
              <span className={`text-body px-2 py-0.5 rounded border ${langColors[script.language] ?? 'text-text-muted border-border'}`}>
                {script.language}
              </span>
              <a
                href={`/scripts/${script.id}/edit`}
                className="text-text-muted hover:text-accent transition-colors shrink-0 text-xs"
                aria-label={`Edit ${script.title}`}
                title={tu('edit')}
              >
                <Pencil size={12} />
              </a>
              <DeleteRowButton
                endpoint={`/api/scripts/${script.id}`}
                label={script.title}
              />
            </div>

            {script.description && (
              <div className="px-4 py-2 border-b border-border">
                <p className="text-text-muted text-xs">{script.description}</p>
              </div>
            )}

            <div className="relative">
              <CodeBlock code={script.content} language={script.language} />
              <CopyButton content={script.content} />
            </div>

            {script.tags.length > 0 && (
              <div className="px-4 py-2 border-t border-border flex items-center gap-2 flex-wrap">
                <Tag size={10} className="text-text-muted text-xs" />
                {script.tags.map(tag => (
                  <span key={tag} className="text-xs text-text-muted bg-hover/5 px-2 py-0.5 rounded">
                    {tag}
                  </span>
                ))}
              </div>
            )}

            <ScriptRunner scriptId={script.id} language={script.language} />
          </div>
        ))}
      </div>
    </div>
  )
}
