'use client'
// All templates (lib/devices.ts TEMPLATES) with the same faces the rack view draws. If the site has reference
// pictures in data/visio-ref (not part of CMD), they are shown under each model for comparison.
import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { BUILTIN, TEMPLATES, type DeviceTemplate } from '@/lib/devices'
import { Rows3, Server, FileJson } from 'lucide-react'
import { placeOf } from '@/lib/devicePlace'
import Link from 'next/link'
import DeviceFace, { TowerFace } from '@/components/registry/DeviceFace'
import { faceAspect } from '@/lib/face/auto'
import { useInventory } from '@/hooks/useInventory'

// a 19-inch panel is 482.6 mm wide and 44.45 mm per rack unit: draw it in those proportions
const rackAspect = (units: number, width = 1) => `${482.6 * (width > 0 && width < 1 ? width : 1)} / ${44.45 * Math.max(1, units)}`

function Reference({ id, side, tall }: { id: string; side: 'front' | 'rear'; tall?: boolean }) {
  const [shown, setShown] = useState(true)
  if (!shown) return null
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/templates/ref?id=${encodeURIComponent(id)}&side=${side}`} alt="" loading="lazy" onError={() => setShown(false)} className={tall ? 'max-h-[360px] w-auto bg-white/5 rounded-sm' : 'max-w-[1000px] w-full h-auto bg-white/5 rounded-sm'} />
}

// the file the template comes from: the catalog/built-in set in the code, or this site's data/templates
function fileOf(tpl: DeviceTemplate): string {
  if (!BUILTIN[tpl.id] || BUILTIN[tpl.id] !== TEMPLATES[tpl.id]) return `data/templates/${tpl.id}.json`
  return `app/src/devices/…/${tpl.id}.json`
}

function Card({ tpl, refs }: { tpl: DeviceTemplate; refs: boolean }) {
  const t = useTranslations('templates')
  const [file, setFile] = useState(false)
  const place = placeOf(tpl)
  return (
    <div id={tpl.id} className="rounded-lg border border-border bg-surface p-3 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-text-primary">{tpl.vendor} {tpl.model}</span>
        <span className="flex items-center gap-3 text-[11px] text-text-muted font-mono">
          {tpl.id} · {tpl.kind}{tpl.kind !== 'tower' ? ` · ${tpl.units}U` : ''}
          {<Link href={`/inventory/templates/${tpl.id}/edit`} className="font-sans text-accent hover:underline">{t('edit')}</Link>}
        </span>
      </div>
      {tpl.kind === 'tower' ? (
        <div className="flex gap-6 items-start flex-wrap">
          {tpl.layout ? (['front', 'rear'] as const).map((s) => (
            <div key={s} className="space-y-1"><span className="text-[10px] uppercase tracking-wide text-text-muted">{t(s)}</span><TowerFace name={tpl.model} sub="" templateId={tpl.id} side={s} size="lg" caption={false} /></div>
          )) : <TowerFace name={tpl.model} sub="" templateId={tpl.id} />}{refs && <div className="flex gap-3 flex-wrap"><Reference id={tpl.id} side="front" tall /><Reference id={tpl.id} side="rear" tall /></div>}</div>
      ) : (
        (['front', 'rear'] as const).map((side) => (
          <div key={side} className="space-y-1">
            <span className="text-[10px] uppercase tracking-wide text-text-muted">{t(side)}</span>
            <div style={faceAspect(tpl, side)
              ? { aspectRatio: faceAspect(tpl, side) as number }
              : { aspectRatio: rackAspect(tpl.units, tpl.width), maxWidth: `${Math.round(1000 * (tpl.width && tpl.width < 1 ? tpl.width : 1))}px` }}
              className={faceAspect(tpl, side) ? 'w-full max-w-[560px]' : 'w-full'}><DeviceFace templateId={tpl.id} side={side} name={tpl.model} sub={tpl.vendor} /></div>
            {refs && <Reference id={tpl.id} side={side} />}
          </div>
        ))
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-muted">
        <span className="inline-flex items-center gap-1"><Rows3 size={12} /> {t(`where.rack.${place.rack}`)}</span>
        <span className="inline-flex items-center gap-1"><Server size={12} /> {t(`where.infra.${place.infra}`)}</span>
        <button type="button" onClick={() => setFile((v) => !v)} aria-expanded={file} className="inline-flex items-center gap-1 text-accent hover:underline ml-auto">
          <FileJson size={12} /> {file ? t('hideFile') : t('showFile')}
        </button>
      </div>
      {file && (
        <div className="space-y-1">
          <span className="text-[11px] font-mono text-text-muted">{fileOf(tpl)}</span>
          <pre className="max-h-96 overflow-auto rounded-sm border border-border bg-background p-2 text-[11px] leading-snug text-text-primary">{JSON.stringify(tpl, null, 2)}</pre>
        </div>
      )}
      {tpl.source && <p className="text-[11px] text-text-muted">{tpl.source}</p>}
    </div>
  )
}

export default function TemplateGallery() {
  const t = useTranslations('templates')
  const inv = useInventory()   // registers the site's own templates (data/templates) in TEMPLATES
  const [vendor, setVendor] = useState('')
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [refs, setRefs] = useState(true)
  const all = useMemo(() => Object.values(TEMPLATES).sort((a, b) => `${a.vendor} ${a.model}`.localeCompare(`${b.vendor} ${b.model}`, undefined, { numeric: true })), [inv]) // eslint-disable-line react-hooks/exhaustive-deps -- re-read once the site templates arrive
  const vendors = useMemo(() => Array.from(new Set(all.map((x) => x.vendor))).sort(), [all])
  const kinds = useMemo(() => Array.from(new Set(all.map((x) => x.kind))).sort(), [all])
  const list = all.filter((x) => (!vendor || x.vendor === vendor) && (!kind || x.kind === kind) && (!q || `${x.vendor} ${x.model} ${x.id}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select value={vendor} onChange={(e) => setVendor(e.target.value)} className="rounded border border-border bg-surface px-2 py-1">
          <option value="">{t('allVendors')} ({all.length})</option>
          {vendors.map((v) => <option key={v} value={v}>{v} ({all.filter((x) => x.vendor === v).length})</option>)}
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('role')} className="rounded border border-border bg-surface px-2 py-1">
          <option value="">{t('allRoles')}</option>
          {kinds.map((k) => <option key={k} value={k}>{t(`kind.${k}`)} ({all.filter((x) => x.kind === k).length})</option>)}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} className="rounded border border-border bg-surface px-2 py-1 w-56" />
        <label className="flex items-center gap-1 text-text-muted"><input type="checkbox" checked={refs} onChange={(e) => setRefs(e.target.checked)} />{t('showRefs')}</label>
        <span className="text-text-muted">{t('shown', { n: list.length })}</span>
      </div>
      <div className="grid gap-3 grid-cols-1">
        {list.map((tpl) => <Card key={tpl.id} tpl={tpl} refs={refs} />)}
      </div>
    </div>
  )
}
