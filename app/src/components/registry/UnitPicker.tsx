'use client'

// Where in the rack a device stands: the rack as a column of units, top to bottom, with who stands in each. A click
// puts the device there (its lowest unit); a unit that is taken, or where the device would not fit, cannot be picked.
// Nothing picked — it stands beside the rack.
import { useTranslations } from 'next-intl'
import { freeSlot, inUnit, takenBy, unitsOf, type Standing } from '@/lib/registry/rackSpace'

export default function UnitPicker({ heightU, devices, device, value, onChange }: {
  heightU: number
  /** what stands in this rack already */
  devices: Standing[]
  /** the device being placed */
  device: Standing
  value: number | null; onChange: (u: number | null) => void
}) {
  const t = useTranslations('registry')
  const units = unitsOf(device)
  const free = Array.from({ length: heightU }, (_, i) => i + 1).filter((u) => freeSlot(devices, device, u, heightU) !== null)
  const canStand = new Set(free)
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" onClick={() => onChange(null)} aria-pressed={value === null}
          className={`rounded-sm border px-2 py-1 ${value === null ? 'border-accent/60 bg-accent/15 text-accent' : 'border-border text-text-muted hover:text-text-primary'}`}>{t('besideRack')}</button>
        <span className="text-text-muted">{value === null ? t('unitHint', { u: units }) : units > 1 ? `U${value}–${value + units - 1}` : `U${value}`}</span>
        {free.length === 0 && <span className="text-amber-400">{t('rackFull')}</span>}
      </div>
      <div role="radiogroup" aria-label={t('f.positionU')} className="max-h-64 overflow-y-auto rounded-sm border border-border bg-background p-1">
        {Array.from({ length: heightU }, (_, i) => heightU - i).map((u) => {
          const here = inUnit(devices.filter((d) => d.id !== device.id), u)
          const mine = value !== null && u >= value && u < value + units
          const ok = canStand.has(u)
          const who = here.map((d) => d.name).join(' · ')
          const why = ok ? t('unitPick', { u }) : t('unitTaken', { name: takenBy(devices, device, u)?.name ?? who ?? '' })
          return (
            <button key={u} type="button" role="radio" aria-checked={u === value} disabled={!ok} title={ok || takenBy(devices, device, u) ? why : t('unitTooHigh')} onClick={() => onChange(u)}
              className={`flex h-[22px] w-full items-center gap-2 border-b border-border/40 px-1.5 text-left text-[11px] last:border-b-0 ${mine ? 'bg-accent/20 text-accent' : ok ? 'text-text-muted hover:bg-accent/10 hover:text-text-primary' : 'cursor-not-allowed text-text-muted/70'}`}>
              <span className="w-6 shrink-0 text-right font-mono tabular-nums">{u}</span>
              <span className={`h-3 w-1 shrink-0 rounded-full ${mine ? 'bg-accent' : here.length ? 'bg-amber-400/70' : 'bg-border'}`} />
              <span className={`truncate ${here.length && !mine ? 'text-text-primary' : ''}`}>{[mine ? device.name || t('thisDevice') : '', who].filter(Boolean).join(' · ') || t('freeU')}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
