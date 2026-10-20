'use client'
// All templates (lib/devices.ts TEMPLATES) with the same faces the rack view draws. If the site has reference
// pictures in data/visio-ref (not part of CMD), they are shown under each model for comparison.
import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { TEMPLATES, type DeviceTemplate } from '@/lib/devices'
import Link from 'next/link'
import DeviceFace, { TowerFace } from '@/components/registry/DeviceFace'
import { useInventory } from '@/hooks/useInventory'

// a 19-inch panel is 482.6 mm wide and 44.45 mm per rack unit: draw it in those proportions
const rackAspect = (units: number) => `482.6 / ${44.45 * Math.max(1, units)}`

function Reference({ id, side, tall }: { id: string; side: 'front' | 'rear'; tall?: boolean }) {
  const [shown, setShown] = useState(true)
  if (!shown) return null
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/templates/ref?id=${encodeURIComponent(id)}&side=${side}`} alt="" loading="lazy" onError={() => setShown(false)} className={tall ? 'max-h-[360px] w-auto bg-white/5 rounded-sm' : 'max-w-[1000px] w-full h-auto bg-white/5 rounded-sm'} />
}

function Card({ tpl, refs }: { tpl: DeviceTemplate; refs: boolean }) {
  const t = useTranslations('templates')
  return (
    <div id={tpl.id} className="rounded-lg border border-border bg-surface p-3 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-text-primary">{tpl.vendor} {tpl.model}</span>
        <span className="flex items-center gap-3 text-[11px] text-text-muted font-mono">
          {tpl.id} · {tpl.kind}{tpl.kind !== 'tower' ? ` · ${tpl.units}U` : ''}
          {tpl.kind !== 'tower' && tpl.kind !== 'blade' && <Link href={`/inventory/templates/${tpl.id}/edit`} className="font-sans text-accent hover:underline">{t('edit')}</Link>}
        </span>
      </div>
      {tpl.kind === 'tower' ? (
        <div className="flex gap-6 items-start"><TowerFace name={tpl.model} sub="" templateId={tpl.id} />{refs && <div className="flex gap-3 flex-wrap"><Reference id={tpl.id} side="front" tall /><Reference id={tpl.id} side="rear" tall /></div>}</div>
      ) : (
        (['front', 'rear'] as const).map((side) => (
          <div key={side} className="space-y-1">
            <span className="text-[10px] uppercase tracking-wide text-text-muted">{t(side)}</span>
            <div style={{ aspectRatio: rackAspect(tpl.units) }} className="w-full max-w-[1000px]"><DeviceFace templateId={tpl.id} side={side} name={tpl.model} sub={tpl.vendor} /></div>
            {refs && <Reference id={tpl.id} side={side} />}
          </div>
        ))
      )}
      {tpl.source && <p className="text-[11px] text-text-muted">{tpl.source}</p>}
    </div>
  )
}

export default function TemplateGallery() {
  const t = useTranslations('templates')
  const inv = useInventory()   // registers the site's own templates (data/templates) in TEMPLATES
  const [vendor, setVendor] = useState('')
  const [q, setQ] = useState('')
  const [refs, setRefs] = useState(true)
  const all = useMemo(() => Object.values(TEMPLATES).sort((a, b) => `${a.vendor} ${a.model}`.localeCompare(`${b.vendor} ${b.model}`, undefined, { numeric: true })), [inv]) // eslint-disable-line react-hooks/exhaustive-deps -- re-read once the site templates arrive
  const vendors = useMemo(() => Array.from(new Set(all.map((x) => x.vendor))).sort(), [all])
  const list = all.filter((x) => (!vendor || x.vendor === vendor) && (!q || `${x.vendor} ${x.model} ${x.id}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select value={vendor} onChange={(e) => setVendor(e.target.value)} className="rounded border border-border bg-surface px-2 py-1">
          <option value="">{t('allVendors')} ({all.length})</option>
          {vendors.map((v) => <option key={v} value={v}>{v} ({all.filter((x) => x.vendor === v).length})</option>)}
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
