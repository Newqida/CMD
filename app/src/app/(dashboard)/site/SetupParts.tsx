'use client'

// Setup, in steps. The overview says, one line a step, what is done and what is not, and each step is a page
// of its own with only what belongs to it: its state, and the form that changes it. The why and the how-it-
// works live in Knowledge → FAQ, one click away, instead of in paragraphs above every card.

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import {
  PlugZap, Boxes, Server, Network, SlidersHorizontal, CheckCircle2, CircleDashed, XCircle, CirclePlus,
  RefreshCw, ArrowRight, HelpCircle, LayoutGrid, Loader2,
} from 'lucide-react'
import type { SiteStatus, ModuleState } from '@/lib/siteStatus'
import type { Section } from '@/lib/site/schema'
import { MODULE_DEFS } from '@/modules/defs'
import SiteEditor from '@/components/site/editor/SiteEditor'

import { SETUP_STEPS, type SetupStep } from './steps'

/** which editor sections each step owns */
const EDITS: Record<SetupStep, Section[]> = {
  sources: [],
  modules: [],                        // the module list below is its own editor
  hardware: ['rack'],
  network: ['devices', 'gateway', 'services', 'portNames'],
  extras: ['electricity', 'customTiles', 'stack'],
}
const ICON: Record<SetupStep, ReactNode> = {
  sources: <PlugZap size={15} />, modules: <Boxes size={15} />, hardware: <Server size={15} />,
  network: <Network size={15} />, extras: <SlidersHorizontal size={15} />,
}
const INSTALL: Record<string, string> = Object.fromEntries(MODULE_DEFS.map((m) => [m.id, m.install]))

type Tone = 'done' | 'todo' | 'bad' | 'optional'

function useSiteStatus() {
  const [d, setD] = useState<SiteStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    try {
      const r = await fetch('/api/site/status', { cache: 'no-store' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      setD(await r.json()); setErr(null)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { queueMicrotask(() => { void load() }) }, [load])
  return { d, err, busy, load }
}

/** One line of state per step, worked out from the same status the pages show. */
function stepState(step: SetupStep, d: SiteStatus): { tone: Tone; n?: number; of?: number } {
  const todo = (ids: string[]) => d.todo.filter((x) => ids.includes(x.id))
  switch (step) {
    case 'sources': {
      const set = d.connections.filter((c) => c.configured)
      const ok = set.filter((c) => c.ok === true).length
      return { tone: ok === 0 ? 'todo' : set.some((c) => c.ok === false) ? 'bad' : 'done', n: ok, of: d.connections.length }
    }
    case 'modules': {
      const on = d.modules.filter((m) => m.state === 'ok').length
      return { tone: d.modules.some((m) => m.state === 'noData') ? 'bad' : on > 0 ? 'done' : 'todo', n: on, of: d.modules.length }
    }
    case 'hardware': {
      const l = todo(['rack', 'instance', 'cards'])
      return { tone: l.every((x) => x.done) ? 'done' : 'todo', n: l.filter((x) => x.done).length, of: l.length }
    }
    case 'network': {
      const l = todo(['devices', 'gateway', 'services'])
      return { tone: l.every((x) => x.done) ? 'done' : 'todo', n: l.filter((x) => x.done).length, of: l.length }
    }
    case 'extras':
      return { tone: 'optional' }
  }
}

function ToneIcon({ tone }: { tone: Tone }) {
  if (tone === 'done') return <CheckCircle2 size={16} className="text-accent" />
  if (tone === 'bad') return <XCircle size={16} className="text-red-400" />
  if (tone === 'optional') return <CirclePlus size={16} className="text-text-muted" />
  return <CircleDashed size={16} className="text-yellow-400" />
}

function Recheck({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const t = useTranslations('setup')
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-text-muted hover:text-accent hover:border-accent/40">
      <RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> {t('recheck')}
    </button>
  )
}

function Faq({ id }: { id: string }) {
  const t = useTranslations('setup')
  return (
    <Link href={`/wiki/guide#${id}`} className="inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent">
      <HelpCircle size={12} />{t('howItWorks')}
    </Link>
  )
}

/** The left menu of Setup: the overview and the five steps, with the step's state beside its name. */
export function SetupNav() {
  const t = useTranslations('setup')
  const path = usePathname()
  const { d } = useSiteStatus()
  const item = (href: string, label: string, icon: ReactNode, tone?: Tone) => {
    const active = path === href
    return (
      <Link key={href} href={href} aria-current={active ? 'page' : undefined}
        className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-sm transition-colors ${active ? 'bg-accent/10 text-accent' : 'text-text-muted hover:text-text-primary hover:bg-hover/5'}`}>
        <span className="shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
        {tone && <span className="ml-auto shrink-0"><ToneIcon tone={tone} /></span>}
      </Link>
    )
  }
  return (
    <nav aria-label={t('title')} className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible lg:sticky lg:top-4">
      {item('/site', t('overview'), <LayoutGrid size={15} />)}
      {SETUP_STEPS.map((s, i) => item(`/site/${s}`, `${i + 1}. ${t(`step.${s}.title`)}`, ICON[s], d ? stepState(s, d).tone : undefined))}
    </nav>
  )
}

/** /site — the steps, each one line, each a link. */
export function SetupOverview() {
  const t = useTranslations('setup')
  const { d, err, busy, load } = useSiteStatus()
  if (!d) return <Waiting err={err} />
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <p className="text-sm text-text-muted">{t('overviewLead')}</p>
        <span className="ml-auto flex items-center gap-3"><Faq id="setup" /><Recheck busy={busy} onClick={() => void load()} /></span>
      </div>
      <ol className="space-y-2">
        {SETUP_STEPS.map((s, i) => {
          const st = stepState(s, d)
          return (
            <li key={s}>
              <Link href={`/site/${s}`} className="flex items-center gap-3 rounded-xl border border-border bg-surface p-4 hover:border-accent/50 transition-colors">
                <span className="w-7 h-7 shrink-0 rounded-full border border-border flex items-center justify-center text-xs font-mono text-text-muted">{i + 1}</span>
                <span className="text-text-muted shrink-0">{ICON[s]}</span>
                <span className="min-w-0">
                  <span className="block text-sm text-text-primary font-medium">{t(`step.${s}.title`)}</span>
                  <span className="block text-xs text-text-muted">{t(`step.${s}.what`)}</span>
                </span>
                <span className="ml-auto flex items-center gap-2 shrink-0 text-xs">
                  <ToneIcon tone={st.tone} />
                  <span className="text-text-muted hidden sm:inline">
                    {st.tone === 'optional' ? t('optional') : t('progress', { n: st.n ?? 0, of: st.of ?? 0 })}
                  </span>
                  <ArrowRight size={14} className="text-text-muted" />
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Waiting({ err }: { err: string | null }) {
  const t = useTranslations('setup')
  return (
    <div className="text-xs text-text-muted py-16 text-center flex items-center justify-center gap-2">
      {err ? `${t('error')}: ${err}` : <><Loader2 size={14} className="animate-spin" />{t('loading')}</>}
    </div>
  )
}

/** /site/<step> — the state of that step and the form that changes it. */
export function SetupStepView({ step, isAdmin }: { step: SetupStep; isAdmin: boolean }) {
  const t = useTranslations('setup')
  const { d, err, busy, load } = useSiteStatus()
  if (!d) return <Waiting err={err} />
  const idx = SETUP_STEPS.indexOf(step)
  const next = SETUP_STEPS[idx + 1]
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base text-text-primary font-medium">{ICON[step]}{idx + 1}. {t(`step.${step}.title`)}</h2>
          <p className="text-sm text-text-muted mt-0.5">{t(`step.${step}.what`)}</p>
        </div>
        <span className="ml-auto flex items-center gap-3"><Faq id={`setup-${step}`} /><Recheck busy={busy} onClick={() => void load()} /></span>
      </div>

      {step === 'sources' && <Sources d={d} />}
      {step === 'modules' && <Modules d={d} isAdmin={isAdmin} onSaved={() => void load()} />}
      {step === 'hardware' && <SelfReported d={d} />}
      {step === 'hardware' && <Todo d={d} ids={['rack', 'instance', 'cards']} />}
      {step === 'hardware' && <RackState d={d} />}
      {step === 'network' && <Todo d={d} ids={['devices', 'gateway', 'services']} />}

      {EDITS[step].length > 0 && (isAdmin
        ? <SiteEditor only={EDITS[step]} />
        : <p className="text-xs text-text-muted">{t('adminOnly')}</p>)}

      {next && (
        <div className="flex justify-end">
          <Link href={`/site/${next}`} className="inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 text-sm text-accent hover:bg-accent/20">
            {t('next', { step: t(`step.${next}.title`) })}<ArrowRight size={14} />
          </Link>
        </div>
      )}
    </div>
  )
}

function Box({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3"><h3 className="text-sm text-text-primary font-medium">{title}</h3>{right && <span className="ml-auto">{right}</span>}</div>
      {children}
    </section>
  )
}

function Sources({ d }: { d: SiteStatus }) {
  const t = useTranslations('setup')
  const ts = useTranslations('site')
  return (
    <Box title={t('sources.title')} right={<span className="text-xs text-text-muted">{t('sources.guests', { n: d.counts.guests })}</span>}>
      <ul className="divide-y divide-border/40">
        {d.connections.map((c) => {
          const tone: Tone = !c.configured ? 'optional' : c.ok === false ? 'bad' : c.ok ? 'done' : 'todo'
          return (
            <li key={c.id} className="flex items-center gap-3 py-2.5 text-sm">
              <ToneIcon tone={tone} />
              <span className="text-text-primary w-32 shrink-0">{ts(`conn.${c.id}`)}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-text-muted">{t(`sources.state.${tone}`)}</span>
                {c.configured && c.detail && <span className="block font-mono text-xs text-text-muted truncate">{c.detail}</span>}
              </span>
            </li>
          )
        })}
      </ul>
      <p className="mt-3 text-xs text-text-muted">
        {t('sources.where')}{' '}
        <Link href="/settings?tab=sites" className="text-accent hover:underline">{t('sources.whereLink')}</Link>
      </p>
    </Box>
  )
}

/** Each module once: what it gives, whether it works, a switch, and — folded — how to get its data. */
function Modules({ d, isAdmin, onSaved }: { d: SiteStatus; isAdmin: boolean; onSaved: () => void }) {
  const t = useTranslations('setup')
  const ts = useTranslations('site')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const toggle = async (id: string, on: boolean) => {
    setBusy(id); setErr(null)
    try {
      const cur = await fetch('/api/site/config', { cache: 'no-store' }).then((r) => r.json()) as { sections: { modules?: Record<string, boolean> } }
      const value = { ...(cur.sections.modules ?? {}), [id]: on }
      const r = await fetch('/api/site/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section: 'modules', value }) })
      if (!r.ok) { const j = await r.json().catch(() => ({})) as { error?: string }; setErr(j.error ?? `HTTP ${r.status}`); return }
      onSaved()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(null) }
  }

  const TONE: Record<ModuleState, Tone> = { ok: 'done', noData: 'bad', off: 'optional', available: 'todo' }
  return (
    <Box title={t('modules.title')}>
      {err && <p role="alert" className="mb-2 text-xs text-red-400">{err}</p>}
      <ul className="divide-y divide-border/40">
        {d.modules.map((m) => (
          <li key={m.id} className="py-2.5">
            <div className="flex items-center gap-3">
              <ToneIcon tone={TONE[m.state]} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-text-primary">{ts(`mod.gives.${m.id}`)}</span>
                <span className="block text-xs text-text-muted"><code className="font-mono">{m.id}</code> · {t(`modules.state.${m.state}`)}</span>
              </span>
              {isAdmin && (
                <button type="button" role="switch" aria-checked={m.enabled} disabled={busy !== null}
                  onClick={() => void toggle(m.id, !m.enabled)} aria-label={`${ts(`mod.gives.${m.id}`)}`}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${m.enabled ? 'bg-accent/70' : 'bg-border'}`}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${m.enabled ? 'left-4.5' : 'left-0.5'}`} />
                </button>
              )}
            </div>
            {(m.state === 'noData' || m.state === 'off') && INSTALL[m.id] && (
              <details className="mt-1.5 ml-7 text-xs text-text-muted">
                <summary className="cursor-pointer hover:text-text-primary">{t('modules.howToGet')}</summary>
                <code className="mt-1 block font-mono text-text-primary whitespace-pre-wrap">{INSTALL[m.id]}</code>
              </details>
            )}
          </li>
        ))}
      </ul>
    </Box>
  )
}

function Todo({ d, ids }: { d: SiteStatus; ids: string[] }) {
  const t = useTranslations('setup')
  const list = d.todo.filter((x) => ids.includes(x.id))
  if (list.length === 0) return null
  return (
    <Box title={t('todo.title')}>
      <ul className="space-y-2">
        {list.map((x) => (
          <li key={x.id} className="flex items-start gap-3 text-sm">
            <span className="mt-0.5"><ToneIcon tone={x.done ? 'done' : 'todo'} /></span>
            <span>
              <span className={`block ${x.done ? 'text-text-muted' : 'text-text-primary'}`}>{t(`todo.${x.id}.title`)}</span>
              {!x.done && <span className="block text-xs text-text-muted">{t(`todo.${x.id}.how`)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Box>
  )
}

/** Servers that said themselves what they are: shown as found, with nothing asked of the person. */
function SelfReported({ d }: { d: SiteStatus }) {
  const t = useTranslations('setup')
  if (d.selfReported.length === 0) return null
  return (
    <Box title={t('self.title')}>
      <p className="mb-3 text-xs text-text-muted">{t('self.lead')}</p>
      <ul className="grid gap-2 md:grid-cols-2">
        {d.selfReported.map((r) => (
          <li key={r.id}>
            <Link href={`/servers/${r.id}`} className="flex items-start gap-3 rounded-lg border border-border px-3 py-2.5 hover:border-accent/50">
              <ToneIcon tone="done" />
              <span className="min-w-0">
                <span className="block text-sm text-text-primary truncate">{r.name}</span>
                <span className="block text-xs text-text-muted truncate">{[r.model, r.serial && `S/N ${r.serial}`, r.place].filter(Boolean).join(' · ') || '—'}</span>
                <span className="block text-xs text-text-muted">{r.deviceId !== null ? t('self.inRegistry') : t('self.notYet')}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Box>
  )
}

function RackState({ d }: { d: SiteStatus }) {
  const t = useTranslations('setup')
  const ts = useTranslations('site')
  if (d.rack.length === 0) return null
  return (
    <Box title={t('rack.title')}>
      <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {d.rack.map((r) => {
          const n = Object.values(r.items).reduce((a, b) => a + b, 0)
          const tone: Tone = !r.templateFound ? 'bad' : n > 0 ? 'done' : 'todo'
          return (
            <li key={r.device} className="rounded-lg border border-border px-3 py-2.5 text-sm">
              <div className="flex items-center gap-2"><ToneIcon tone={tone} /><span className="text-text-primary truncate">{r.title}</span></div>
              <div className="mt-1 text-xs text-text-muted">
                {tone === 'bad' ? ts('rackNoTemplate') : tone === 'todo' ? ts('rackNoData')
                  : Object.entries(r.items).map(([k, v]) => `${ts(`item.${k}`)} ${v}`).join(' · ')}
              </div>
            </li>
          )
        })}
      </ul>
    </Box>
  )
}
