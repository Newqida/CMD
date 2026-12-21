'use client'

// Site editor (admin only). Sections are described in lib/site/schema.ts, forms in forms.tsx.
// A section has two views: form and JSON. Save — PUT /api/site/config; "Restore from file" — DELETE.
// Edits are applied on top of site.json and take effect at once: collectors pick them up on the next poll.

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SlidersHorizontal, Braces, LayoutList, RotateCcw, Save } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import { SECTIONS, type Section } from '@/lib/site/schema'
import { CustomTilesForm, DevicesForm, ElectricityForm, JsonForm, ModulesForm, RackForm, ServicesForm, type EditorMeta } from './forms'

interface Config extends EditorMeta { sections: Record<Section, unknown>; overridden: string[] }
// sections that have a form; the rest are edited as JSON only
const HAS_FORM: Section[] = ['modules', 'services', 'devices', 'rack', 'customTiles', 'electricity']
const pretty = (v: unknown) => JSON.stringify(v ?? null, null, 2)

/** only — the sections this page edits (a Setup sub-page shows its own, not all nine); default — all */
export default function SiteEditor({ only }: { only?: readonly Section[] } = {}) {
  const list = only && only.length > 0 ? only : SECTIONS
  const t = useTranslations('site.edit')
  const router = useRouter()
  const [cfg, setCfg] = useState<Config | null>(null)
  const [section, setSection] = useState<Section>('modules')
  const [draft, setDraft] = useState<unknown>(null)
  const [json, setJson] = useState<string | null>(null)      // not null — the section is open as JSON
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  const open = (c: Config, s: Section) => {
    setSection(s); setDraft(c.sections[s] ?? (s === 'customTiles' ? [] : s === 'electricity' ? {} : c.sections[s])); setErr(null); setSaved(false)
    setJson(HAS_FORM.includes(s) ? null : pretty(c.sections[s]))
  }
  useEffect(() => {
    fetch('/api/site/config', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((c: Config) => { setCfg(c); open(c, list[0]) })
      .catch(e => setErr(e instanceof Error ? e.message : String(e)))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- loaded once; `list` is fixed for the page
  }, [])

  if (!cfg) return err ? <div className="text-body text-red-400">{err}</div> : null

  const dirty = json !== null ? json !== pretty(cfg.sections[section]) : JSON.stringify(draft) !== JSON.stringify(cfg.sections[section])
  const call = async (method: 'PUT' | 'DELETE', value?: unknown) => {
    setBusy(true); setErr(null); setSaved(false)
    try {
      const res = await fetch(method === 'PUT' ? '/api/site/config' : `/api/site/config?section=${section}`, {
        method, headers: method === 'PUT' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'PUT' ? JSON.stringify({ section, value }) : undefined,
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(body.error ?? `HTTP ${res.status}`); return }
      setCfg(body); setDraft(body.sections[section]); if (json !== null) setJson(pretty(body.sections[section]))
      setSaved(true); router.refresh()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const save = () => {
    if (json === null) return void call('PUT', draft)
    try { void call('PUT', JSON.parse(json)) } catch (e) { setErr(`${t('jsonError')}: ${e instanceof Error ? e.message : ''}`) }
  }
  const toggleJson = () => {
    setErr(null)
    if (json === null) return setJson(pretty(draft))
    try { setDraft(JSON.parse(json)); setJson(null) } catch (e) { setErr(`${t('jsonError')}: ${e instanceof Error ? e.message : ''}`) }
  }
  const meta: EditorMeta = { modules: cfg.modules, templates: cfg.templates, guests: cfg.guests, labels: cfg.labels, prometheusInstance: cfg.prometheusInstance, registry: cfg.registry }
  const form = { value: draft as never, onChange: (v: unknown) => { setDraft(v); setSaved(false) }, meta }

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <SlidersHorizontal size={16} className="ic-compute" />
        <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
        <InfoHint text={t('hint')} />
      </div>

      {list.length > 1 && <div className="flex flex-wrap gap-1 mb-4">
        {list.map(s => (
          <button key={s} type="button" onClick={() => { if (!dirty || confirm(t('discard'))) open(cfg, s) }}
            className={`flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-body border transition-colors ${s === section ? 'bg-accent/15 text-accent border-accent/30' : 'text-text-muted border-transparent hover:text-text-primary hover:bg-hover/5'}`}>
            {t(`sec.${s}`)}
            {cfg.overridden.includes(s) && <span className="h-1.5 w-1.5 rounded-full bg-accent" title={t('changed')} />}
          </button>
        ))}
      </div>}

      <h2 className="mb-3 flex items-center gap-1.5 text-sm font-medium text-text-primary">{t(`sec.${section}`)} <InfoHint text={t(`about.${section}`)} /></h2>

      {((section === 'rack' && cfg.registry?.rack) || (section === 'devices' && cfg.registry?.devices)) && (
        <p className="mb-3 text-xs text-text-muted">{t(section === 'rack' ? 'fromInventory' : 'besidesInventory')} <Link href="/inventory" className="text-accent hover:underline">{t('toInventory')}</Link></p>
      )}

      {json !== null ? <JsonForm text={json} onChange={v => { setJson(v); setSaved(false) }} error={null} />
        : section === 'modules' ? <ModulesForm {...form} />
        : section === 'services' ? <ServicesForm {...form} />
        : section === 'devices' ? <DevicesForm {...form} />
        : section === 'customTiles' ? <CustomTilesForm {...form} />
        : section === 'electricity' ? <ElectricityForm {...form} />
        : <RackForm {...form} />}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={busy || !dirty} className="flex items-center gap-1.5 rounded-sm border border-accent/30 bg-accent/10 px-3 py-1.5 text-body text-accent hover:bg-accent/20 disabled:opacity-40">
          <Save size={12} /> {busy ? t('saving') : t('save')}
        </button>
        {HAS_FORM.includes(section) && (
          <button type="button" onClick={toggleJson} className="flex items-center gap-1.5 rounded-sm border border-border px-3 py-1.5 text-body text-text-muted hover:text-text-primary">
            {json === null ? <><Braces size={12} /> {t('asJson')}</> : <><LayoutList size={12} /> {t('asForm')}</>}
          </button>
        )}
        {cfg.overridden.includes(section) && !(section === 'rack' && cfg.registry?.rack) && (
          <button type="button" disabled={busy} onClick={() => { if (confirm(t('resetConfirm'))) void call('DELETE') }} className="flex items-center gap-1.5 rounded-sm border border-border px-3 py-1.5 text-body text-text-muted hover:text-yellow-400">
            <RotateCcw size={12} /> {t('reset')}
          </button>
        )}
        {saved && !err && <span className="text-body text-accent">{t('saved')}</span>}
        {err && <span className="text-body text-red-400">{err}</span>}
      </div>
    </div>
  )
}
