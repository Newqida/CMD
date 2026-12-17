'use client'

// Infrastructure when more than one machine reports: every place with its racks, drawn as on the rack page
// (front and rear; editors drag devices between units), and what stands beside them — towers, PCs, laptops,
// and the servers agents report from. A server an agent answers for opens its own page: its Proxmox, its
// CTs and VMs. Data — /api/registry/places and the registry's devices.

import { useTranslations } from 'next-intl'
import { MapPin } from 'lucide-react'
import LocationPanel from '@/components/registry/LocationPanel'
import { listUrl, useJson, type DeviceRow } from '@/components/registry/api'
import type { InfraLocation } from '@/lib/infraLocations'

export default function InfraPlaces({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('infrastructure.places')
  const places = useJson<InfraLocation[]>('/api/registry/places')
  const devs = useJson<DeviceRow[]>(listUrl('device'))
  const reload = () => { places.reload(); devs.reload() }
  if (!places.data || !devs.data) return <p className="py-8 text-center text-xs text-text-muted">{places.error ?? devs.error ?? t('loading')}</p>
  const shown = places.data.filter((p) => p.racks.length > 0 || p.machines.length > 0)
  if (shown.length === 0) return <p className="rounded-xl border border-border bg-surface p-4 text-xs text-text-muted">{t('none')}</p>
  return (
    <section className="space-y-4" aria-label={t('title')}>
      <div className="flex items-center gap-2">
        <MapPin size={15} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
        <span className="text-xs text-text-muted">{t('hint')}</span>
      </div>
      {shown.map((p) => <LocationPanel key={p.key} l={p} devices={devs.data ?? []} canEdit={canEdit} onChanged={reload} />)}
    </section>
  )
}
