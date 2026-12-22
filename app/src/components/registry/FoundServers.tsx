'use client'

// Inventory: servers whose agent reports but which are not in the registry yet. Each is announced with what it
// said about itself, and "Place it" opens the device form already filled in — so the person only says where it
// stands. A container or a VM is never here: it is no iron (lib/registry/snapshot.ts virt).
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { PackagePlus, X } from 'lucide-react'
import { mountable } from '@/lib/registry/rackSpace'
import type { InfraLocation, InfraMachine } from '@/lib/infraLocations'

const HIDDEN_KEY = 'inventory.foundHidden'
const readHidden = (): string[] => {
  try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[] } catch { return [] }
}

/** what the device form starts with for this server */
export function presetOf(m: InfraMachine, l: InfraLocation): Record<string, unknown> {
  // one rack there is no question; the unit is the person's to say
  const rack = l.racks.length === 1 && ['server', 'switch', 'storage', 'ups', 'pdu'].includes(m.role) && mountable(m.templateId) ? l.racks[0].id : ''
  return {
    name: m.name, slug: m.found?.slug ?? m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64),
    role: m.role === 'laptop' ? 'pc' : m.role, templateId: m.templateId ?? '', monitored: true,
    manufacturer: m.found?.vendor ?? '', model: m.found?.model ?? '', serial: m.found?.serial ?? '',
    locationId: l.key.startsWith('loc:') ? Number(l.key.slice(4)) : '',
    rackId: rack,
  }
}

export default function FoundServers({ places, onPlace }: { places: InfraLocation[]; onPlace: (m: InfraMachine, l: InfraLocation) => void }) {
  const t = useTranslations('registry.found')
  const [hidden, setHidden] = useState<string[]>(readHidden)
  const all = places.flatMap((l) => l.machines.filter((m) => m.found).map((m) => ({ m, l })))
  const shown = all.filter(({ m }) => !hidden.includes(m.key))
  const save = (next: string[]) => {
    setHidden(next)
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)) } catch { /* no storage: hidden until the page is left */ }
  }
  if (all.length === 0) return null
  if (shown.length === 0) {
    return <button type="button" onClick={() => save([])} className="text-xs text-text-muted hover:text-accent">{t('showHidden', { n: all.length })}</button>
  }
  return (
    <section role="status" className="rounded-xl border border-accent/40 bg-accent/5 p-4 space-y-3">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-medium text-text-primary"><PackagePlus size={16} className="text-accent" />{t('title', { n: shown.length })}</h2>
        <p className="text-xs text-text-muted mt-0.5">{t('hint')}</p>
      </div>
      <ul className="space-y-2">
        {shown.map(({ m, l }) => (
          <li key={m.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface px-3 py-2">
            <div className="min-w-0 flex-1 basis-60">
              <div className="text-sm text-text-primary">{m.name}</div>
              <div className="text-xs text-text-muted">
                {[m.sub || t('noModel'), m.found?.serial && `S/N ${m.found.serial}`, l.name, (m.found?.disks || m.found?.nics) ? t(m.role === 'switch' ? 'ports' : m.role === 'storage' ? 'disks' : 'parts', { disks: m.found.disks, nics: m.found.nics }) : ''].filter(Boolean).join(' · ')}
              </div>
            </div>
            <button type="button" onClick={() => onPlace(m, l)} className="rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs text-accent hover:bg-accent/20">{t('place')}</button>
            <button type="button" onClick={() => save([...hidden, m.key])} aria-label={t('hide', { name: m.name })} title={t('hide', { name: m.name })} className="p-1 text-text-muted hover:text-text-primary"><X size={14} /></button>
          </li>
        ))}
      </ul>
    </section>
  )
}
