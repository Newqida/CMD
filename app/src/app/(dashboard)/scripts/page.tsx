import { prisma } from '@/lib/prisma'
import { Terminal, Tag, Pencil, History } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import CopyButton from '@/components/scripts/CopyButton'
import ScriptRunner from '@/components/scripts/ScriptRunner'
import CodeBlock from '@/components/scripts/CodeBlock'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import DeleteRowButton from '@/components/DeleteRowButton'
import AnsiblePlaybooks from '@/components/scripts/AnsiblePlaybooks'
import { allowed } from '@/components/RoleGate'
import { notFound } from 'next/navigation'
import { moduleOn } from '@/lib/inventory'

export const dynamic = 'force-dynamic'

const langColors: Record<string, string> = {
  bash:   'text-accent border-accent/30',
  python: 'text-blue-400 border-blue-800',
  yaml:   'text-purple-400 border-purple-800',
}

export default async function ScriptsPage() {
  // the site switched this module off: the feature is gone, not merely hidden from the menu
  if (!moduleOn('scripts')) notFound()

  const tu = await getTranslations('ui')
  const t = await getTranslations('pages')
  const isAdmin = await allowed('admin')   // scripts are created, changed, deleted and run by admins only
  const [scripts, runs] = await Promise.all([
    prisma.script.findMany({ orderBy: { updatedAt: 'desc' } }),
    prisma.scriptRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30 }).catch(() => []),
  ])
  const dur = (a: Date, b: Date | null) => (b ? `${Math.max(1, Math.round((+b - +a) / 1000))} ${tu('scr.sec')}` : '—')

  return (
    <div className="space-y-6">
      <PageHeading flush english={t('scripts')} hint={t('hint.scripts')} guide="tools" kanji="記述" />

      {/* Ansible playbooks (top section) — source: /app/ansible/playbooks/*.yml */}
      <AnsiblePlaybooks canRun={isAdmin} />

      <div className="flex items-center justify-between border-t border-border pt-4">
        <span className="text-text-primary text-body">{tu('scr.custom')} <span className="text-text-muted font-normal text-xs">· {scripts.length}</span></span>
        {isAdmin && <a
          href="/scripts/new"
          className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded-sm hover:bg-accent/20 transition-colors"
        >
          + {tu('scr.new')}
        </a>}
      </div>

      {scripts.length === 0 && (
        <div className="bg-surface border border-border rounded-sm p-12 text-center">
          <Terminal size={32} className="text-text-muted mx-auto mb-3 text-xs" />
          <p className="text-text-muted text-xs">{tu('scr.none')}</p>
          {isAdmin && <a href="/scripts/new" className="text-accent text-body hover:underline mt-2 inline-block">
            {tu('scr.addFirst')}
          </a>}
        </div>
      )}

      <div className="space-y-3">
        {scripts.map(script => (
          <div key={script.id} className="bg-surface border border-border rounded-sm overflow-hidden">
            <div className="px-4 py-3 flex items-center gap-3 border-b border-border">
              <Terminal size={14} className="text-text-muted text-xs" />
              <span className="text-text-primary text-body flex-1">{script.title}</span>
              <span className={`text-body px-2 py-0.5 rounded-sm border ${langColors[script.language] ?? 'text-text-muted border-border'}`}>
                {script.language}
              </span>
              {isAdmin && <><a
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
              /></>}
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
                <Tag size={12} className="text-text-muted text-xs" />
                {script.tags.map(tag => (
                  <span key={tag} className="text-xs text-text-muted bg-hover/5 px-2 py-0.5 rounded-sm">
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {isAdmin && <ScriptRunner scriptId={script.id} language={script.language} />}
          </div>
        ))}
      </div>

      <section className="bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <History size={16} className="ic-security" />
          <h2 className="text-text-primary text-body font-medium">{tu('scr.journal')}</h2>
          <InfoHint text={tu('scr.journalHint')} />
        </div>
        {runs.length === 0 ? <p className="py-4 text-center text-xs text-text-muted">{tu('scr.noRuns')}</p> : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-text-muted border-b border-border/60">
                {(['when', 'who', 'what', 'duration', 'result'] as const).map(k => <th key={k} className="text-left font-medium py-1.5 pr-3">{tu(`scr.col.${k}`)}</th>)}
              </tr></thead>
              <tbody>
                {runs.map(r => (
                  <tr key={r.id} className="border-b border-border/30">
                    <td className="py-1.5 pr-3 font-mono text-text-muted whitespace-nowrap">{r.startedAt.toLocaleString()}</td>
                    <td className="py-1.5 pr-3 text-text-primary">{r.username}</td>
                    <td className="py-1.5 pr-3"><span className="text-text-muted">{tu(`scr.kind.${r.kind === 'ansible' ? 'ansible' : 'script'}`)}</span> <span className="text-text-primary">{r.name}</span></td>
                    <td className="py-1.5 pr-3 font-mono text-text-muted whitespace-nowrap">{dur(r.startedAt, r.endedAt)}</td>
                    <td className="py-1.5 pr-3 font-mono whitespace-nowrap">
                      {r.cancelled ? <span className="text-amber-400">{tu('scr.cancelled')}</span>
                        : r.exitCode === null ? <span className="text-text-muted">{r.endedAt ? '?' : tu('scr.running')}</span>
                        : <span className={r.exitCode === 0 ? 'text-green-400' : 'text-red-400'}>{tu('scr.exit', { code: r.exitCode })}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
