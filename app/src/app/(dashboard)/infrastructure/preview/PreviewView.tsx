'use client'
import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { TEMPLATES } from '@/lib/devices'
import { faceLayout } from '@/lib/face/auto'
import { useInventory } from '@/hooks/useInventory'
import LiveFace, { sampleState } from '@/components/infrastructure/LiveFace'
import { TowerFace } from '@/components/registry/DeviceFace'

export default function PreviewView() {
  const t = useTranslations('templates')
  const inv = useInventory()
  const [kind, setKind] = useState('server')
  const [vendor, setVendor] = useState('')
  const all = useMemo(() => Object.values(TEMPLATES).sort((a, b) => `${a.vendor} ${a.model}`.localeCompare(`${b.vendor} ${b.model}`, undefined, { numeric: true })), [inv]) // eslint-disable-line react-hooks/exhaustive-deps -- re-read once the site templates arrive
  const kinds = Array.from(new Set(all.map((x) => x.kind))).sort()
  const vendors = Array.from(new Set(all.filter((x) => x.kind === kind).map((x) => x.vendor))).sort()
  const list = all.filter((x) => x.kind === kind && (!vendor || x.vendor === vendor))
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select value={kind} onChange={(e) => { setKind(e.target.value); setVendor('') }} aria-label={t('role')} className="rounded border border-border bg-surface px-2 py-1">
          {kinds.map((k) => <option key={k} value={k}>{t(`kind.${k}`)} ({all.filter((x) => x.kind === k).length})</option>)}
        </select>
        <select value={vendor} onChange={(e) => setVendor(e.target.value)} className="rounded border border-border bg-surface px-2 py-1">
          <option value="">{t('allVendors')}</option>
          {vendors.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <span className="text-text-muted">{t('shown', { n: list.length })}</span>
      </div>
      {list.map((tpl) => {
        if (tpl.kind === 'tower') return (
          <div key={tpl.id} id={tpl.id} className="rounded-lg border border-border bg-surface p-3 flex gap-6 flex-wrap">
            <TowerFace name={tpl.model} sub="" templateId={tpl.id} side="front" size="lg" />
            <TowerFace name={tpl.model} sub="" templateId={tpl.id} side="rear" size="lg" />
          </div>
        )
        const l = faceLayout(tpl)
        return (
          <div key={tpl.id} id={tpl.id} className="rounded-lg border border-border bg-surface p-3 space-y-3 max-w-[1180px]">
            {(['front', 'rear'] as const).map((side) => <LiveFace key={side} tpl={tpl} side={side} name={`${tpl.vendor} ${tpl.model}`} state={sampleState([...(l?.front ?? []), ...(l?.rear ?? [])])} />)}
          </div>
        )
      })}
    </div>
  )
}
