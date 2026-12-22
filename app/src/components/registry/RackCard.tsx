'use client'

// Inventory: the rack picked in the tree — front and rear, devices moved by dragging, and beside it what stands in the
// same location outside any rack. Opened only when the rack itself is picked.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ExternalLink, Server as ServerIcon, X } from 'lucide-react'
import RackElevation, { type RackDevice } from './RackElevation'
import type { DeviceRow, RackRow } from './api'
import type { InfraLocation } from '@/lib/infraLocations'

export default function RackCard({ rack, location, devices, places, canEdit, onChanged, onClose }: {
  rack: RackRow; location: string; devices: DeviceRow[]; places: InfraLocation[]; canEdit: boolean; onChanged: () => void; onClose: () => void
}) {
  const t = useTranslations('registry')
  // a device an agent answers for opens that server's page
  const hrefs = new Map(places.flatMap((l) => l.machines).filter((m) => m.key.startsWith('dev:')).map((m) => [Number(m.key.slice(4)), m.href]))
  const list: RackDevice[] = devices.filter((d) => d.status !== 'decommissioned' && (d.rackId === rack.id || (d.rackId === null && d.locationId === rack.locationId)))
    .map(({ id, name, role, templateId, positionU, rackSlot, face, rackId }) => ({ id, name, role, templateId, positionU, rackSlot: rackSlot ?? null, face, rackId }))
  return (
    <section className="rounded-xl border border-border bg-surface min-w-0 overflow-hidden" aria-label={rack.name}>
      <header className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-border bg-linear-to-r from-accent/10 to-transparent">
        <span className="w-8 h-8 rounded-lg bg-accent/15 text-accent flex items-center justify-center shrink-0"><ServerIcon size={16} /></span>
        <div className="min-w-0">
          <h2 className="text-sm text-text-primary font-medium truncate">{rack.name}</h2>
          <p className="text-xs text-text-muted">{[location, `${rack.heightU}U`, t('devicesN', { n: list.filter((d) => d.rackId === rack.id).length })].filter(Boolean).join(' · ')}</p>
        </div>
        <Link href={`/inventory/rack/${rack.id}`} className="ml-auto inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent">{t('place.openRack')}<ExternalLink size={11} /></Link>
        <button type="button" onClick={onClose} className="p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-hover/5" aria-label={t('close')}><X size={15} /></button>
      </header>
      <div className="p-4 overflow-x-auto">
        <RackElevation rack={rack} devices={list} canEdit={canEdit} onChanged={onChanged} hrefOf={(id) => hrefs.get(id) ?? `/inventory/${id}`} />
      </div>
    </section>
  )
}
