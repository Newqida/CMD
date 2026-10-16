'use client'

// Site — installation state: connections, modules (what each gives and how to add it), devices on the diagram,
// what the machine cannot learn itself and needs to be filled in site.json. Data — /api/site/status.

import InfoHint from '@/components/InfoHint'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { PlugZap, Boxes, Server, ListChecks, CheckCircle2, CircleDashed, XCircle, CirclePlus, RefreshCw } from 'lucide-react'
import type { SiteStatus, ModuleState } from '@/lib/siteStatus'
import { MODULE_DEFS } from '@/modules/registry'

// what to install so a module gets data — from the module registry (package names are not translated)
const INSTALL: Record<string, string> = Object.fromEntries(MODULE_DEFS.map(m => [m.id, m.install]))
const TONE: Record<ModuleState, string> = { ok: 'text-accent', noData: 'text-red-400', off: 'text-text-muted', available: 'text-yellow-400' }

function Card({ icon, title, right, children }: { icon: ReactNode; title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-text-muted text-xs">{icon}</span>
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{title}</span>
        {right && <span className="ml-auto">{right}</span>}
      </div>
      {children}
    </div>
  )
}

export default function SiteView() {
  const t = useTranslations('site')
  const [d, setD] = useState<SiteStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    setBusy(true)
    try {
      const r = await fetch('/api/site/status', { cache: 'no-store' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      setD(await r.json()); setErr(null)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])

  if (!d) return <div className="text-xs text-text-muted py-16 text-center">{err ? `${t('error')}: ${err}` : t('loading')}</div>

  const icon = (ok: boolean | null) => ok === null ? <CircleDashed size={14} className="text-text-muted text-xs" /> : ok ? <CheckCircle2 size={14} className="text-accent" /> : <XCircle size={14} className="text-red-400" />
  const mIcon = (s: ModuleState) => s === 'ok' ? <CheckCircle2 size={14} /> : s === 'noData' ? <XCircle size={14} /> : s === 'available' ? <CirclePlus size={14} /> : <CircleDashed size={14} />
  const left = d.todo.filter(x => !x.done).length

  return (
    <div className="space-y-4">
      {/* level */}
      <div className="bg-surface border border-border rounded-xl p-4 flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          {[0, 1, 2].map(n => (
            <span key={n} className={`h-8 w-8 rounded-full border flex items-center justify-center font-mono text-body ${d.level >= n ? 'border-accent/60 bg-accent/10 text-accent' : 'border-border text-text-muted/50'}`}>{n}</span>
          ))}
        </div>
        <div className="min-w-0">
          <div className="text-text-primary text-body">{t(`level.${d.level}.title`)}</div>
          <div className="text-text-muted text-xs">{t(`level.${d.level}.next`)}</div>
        </div>
        <button type="button" onClick={() => void load()} className="ml-auto flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-body text-text-muted hover:text-accent hover:border-accent/40 transition-colors">
          <RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> {t('recheck')}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* connections */}
        <Card icon={<PlugZap size={14} />} title={t('connections')} right={<InfoHint align="right" text={t('guestsFound', { n: d.counts.guests })} />}>
          <div className="space-y-2">
            {d.connections.map(c => (
              <div key={c.id} className="flex items-center gap-2 text-body">
                {icon(c.configured ? c.ok : null)}
                <span className="text-text-primary w-28 shrink-0">{t(`conn.${c.id}`)}</span>
                <span className="font-mono text-text-muted truncate text-xs">{c.configured ? c.detail : t('notSet')}</span>
              </div>
            ))}
          </div>
        </Card>

        {/* what is left to fill in */}
        <div className="xl:col-span-2">
          <Card icon={<ListChecks size={14} />} title={t('todoTitle')} right={<span className="flex items-center gap-2"><span className={`text-body font-mono ${left ? 'text-yellow-400' : 'text-accent'}`}>{t('todoLeft', { n: left })}</span><InfoHint align="right" text={t('todoNote')} /></span>}>
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-2">
              {d.todo.map(x => (
                <div key={x.id} className="flex items-start gap-2 text-body">
                  <span className="mt-0.5">{x.done ? <CheckCircle2 size={14} className="text-accent" /> : <CircleDashed size={14} className="text-yellow-400" />}</span>
                  <div>
                    <div className={x.done ? 'text-text-muted' : 'text-text-primary'}>{t(`todo.${x.id}.title`)}</div>
                    {!x.done && <div className="text-text-muted/80 text-xs">{t(`todo.${x.id}.hint`)}</div>}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      {/* modules */}
      <Card icon={<Boxes size={14} />} title={t('modulesTitle')}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-text-muted/70 text-xs">
                <th className="font-normal pb-2 pr-3">{t('mod.col.module')}</th>
                <th className="font-normal pb-2 pr-3">{t('mod.col.gives')}</th>
                <th className="font-normal pb-2 pr-3">{t('mod.col.state')}</th>
                <th className="font-normal pb-2">{t('mod.col.how')}</th>
              </tr>
            </thead>
            <tbody>
              {d.modules.map(m => (
                <tr key={m.id} className="border-t border-border/30 align-top">
                  <td className="py-2 pr-3 font-mono text-text-primary whitespace-nowrap">{m.id}</td>
                  <td className="py-2 pr-3 text-text-muted text-xs">{t(`mod.gives.${m.id}`)}</td>
                  <td className={`py-2 pr-3 whitespace-nowrap ${TONE[m.state]}`}><span className="inline-flex items-center gap-1.5">{mIcon(m.state)}{t(`mod.state.${m.state}`)}</span></td>
                  <td className="py-2 text-text-muted text-xs">
                    {m.state === 'noData' && <>{t('mod.how.install')} <code className="font-mono text-text-primary">{INSTALL[m.id]}</code></>}
                    {m.state === 'off' && <>{t('mod.how.install')} <code className="font-mono text-text-primary">{INSTALL[m.id]}</code>, {t('mod.how.thenEnable')} <code className="font-mono text-text-primary">{`"${m.id}": true`}</code></>}
                    {m.state === 'available' && <>{t('mod.how.enable')} <code className="font-mono text-text-primary">{`"modules": { "${m.id}": true }`}</code></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* devices on the diagram */}
      <Card icon={<Server size={14} />} title={t('rackTitle')} right={<span className="text-xs text-text-muted">{t('templatesN', { n: d.counts.templates })}</span>}>
        {d.rack.length === 0 ? <div className="text-xs text-text-muted">{t('rackEmpty')}</div> : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {d.rack.map(r => {
              const n = Object.values(r.items).reduce((a, b) => a + b, 0)
              const state: 'ok' | 'bad' | 'warn' = !r.templateFound ? 'bad' : n > 0 ? 'ok' : 'warn'
              return (
                <div key={r.device} className={`rounded-lg border px-3 py-2.5 bg-background/40 ${state === 'bad' ? 'border-red-400/50' : state === 'warn' ? 'border-yellow-400/40' : 'border-border'}`}>
                  <div className="flex items-center gap-2">
                    <span className="text-body text-text-primary truncate">{r.title}</span>
                    <span className="ml-auto text-xs font-mono text-text-muted">{t(`kind.${r.kind === '?' ? 'unknown' : r.kind}`)}</span>
                  </div>
                  <div className="font-mono text-xs text-text-muted mt-0.5">{r.device} · {r.template}</div>
                  <div className="mt-2 text-body">
                    {state === 'bad' && <span className="text-red-400">{t('rackNoTemplate')}</span>}
                    {state === 'warn' && <span className="text-yellow-400">{t('rackNoData')}</span>}
                    {state === 'ok' && <span className="text-text-muted text-xs">{Object.entries(r.items).map(([k, v]) => `${t(`item.${k}`)} ${v}`).join(' · ')}</span>}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </div>
  )
}
