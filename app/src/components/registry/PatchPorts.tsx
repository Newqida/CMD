'use client'

// The ports of a patch panel on its page: every port has a front (the patch cord to a switch) and a back (the wire in
// the wall, or the cable to a server). A port is picked on the panel; each side of it is connected or freed there,
// and the page says what is at the far end once the way goes on through the panel.
import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Cable as CableIcon, Unplug } from 'lucide-react'
import type { PathPort } from '@/lib/registry/cablePath'

export interface PanelPort {
  id: number; name: string
  /** the cable of this side */
  cable: { id: number; status: string; label: string | null; kind: string } | null
  /** what follows after it, up to the last device */
  path: PathPort[]
}

export default function PatchPorts({ count, fiber, ports, canEdit, onConnect, onDisconnect }: {
  count: number; fiber: Set<number>; ports: PanelPort[]; canEdit: boolean
  onConnect: (from: { id?: number; name: string; kind: string }) => void; onDisconnect: (cableId: number) => void
}) {
  const t = useTranslations('registry')
  const [picked, setPicked] = useState<number | null>(null)
  const byName = new Map(ports.map((p) => [p.name.toLowerCase(), p]))
  const side = (n: number, s: 'port' | 'rear') => byName.get(`${s}${n}`)
  const last = (p: PanelPort | undefined) => p?.path.at(-1)
  const used = Array.from({ length: count }, (_, i) => i + 1).filter((n) => side(n, 'port')?.cable || side(n, 'rear')?.cable)

  const end = (n: number, s: 'port' | 'rear') => {
    const p = side(n, s)
    if (!p?.cable) return canEdit
      ? <button type="button" onClick={() => onConnect({ id: p?.id, name: `${s}${n}`, kind: fiber.has(n) ? 'sfp' : 'ethernet' })} className="inline-flex items-center gap-1 text-accent"><CableIcon size={12} /> {t('connect')}</button>
      : <span className="text-text-muted">{t('noCable')}</span>
    const first = p.path[0]
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <CableIcon size={12} className={p.cable.status === 'planned' ? 'text-text-muted' : 'text-accent'} />
        {first && <Link href={`/inventory/${first.device.id}`} className="text-text-primary hover:text-accent">{first.device.name} · {first.name}</Link>}
        <span className="text-text-muted">{[t(`v.${p.cable.kind}` as 'v.copper'), p.cable.label, p.cable.status === 'planned' ? t('v.planned') : null].filter(Boolean).join(' · ')}</span>
        {canEdit && <button type="button" onClick={() => onDisconnect((p.cable as { id: number }).id)} className="p-1 text-text-muted hover:text-red-400" aria-label={t('unplug')} title={t('unplug')}><Unplug size={12} /></button>}
      </span>
    )
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(56px, 1fr))' }}>
        {Array.from({ length: count }, (_, i) => i + 1).map((n) => {
          const f = side(n, 'port'), b = side(n, 'rear')
          const both = !!f?.cable && !!b?.cable
          const tip = [`${t('front')}: ${last(f) ? `${last(f)?.device.name} · ${last(f)?.name}` : t('noCable')}`, `${t('rear')}: ${last(b) ? `${last(b)?.device.name} · ${last(b)?.name}` : t('noCable')}`].join('\n')
          return (
            <button key={n} type="button" onClick={() => setPicked(picked === n ? null : n)} aria-pressed={picked === n} title={tip}
              className={`flex flex-col items-center gap-1 rounded-md border px-1 py-1.5 transition-colors ${picked === n ? 'border-accent bg-accent/15' : both ? 'border-accent/50 bg-accent/5' : f?.cable || b?.cable ? 'border-amber-400/50' : 'border-border hover:border-accent/40'}`}>
              <span className="font-mono text-xs text-text-primary tabular-nums">{n}</span>
              <span className="flex gap-1" aria-hidden>
                <span className={`h-1.5 w-3 rounded-xs ${f?.cable ? 'bg-accent' : 'bg-border'}`} /><span className={`h-1.5 w-3 rounded-xs ${b?.cable ? 'bg-accent' : 'bg-border'}`} />
              </span>
            </button>
          )
        })}
      </div>
      {picked !== null && (
        <dl className="grid gap-2 rounded-md border border-accent/30 bg-accent/5 p-3 text-xs sm:grid-cols-2">
          <div><dt className="mb-1 text-text-muted">{t('portFront', { n: picked })}</dt><dd>{end(picked, 'port')}</dd></div>
          <div><dt className="mb-1 text-text-muted">{t('portBack', { n: picked })}</dt><dd>{end(picked, 'rear')}</dd></div>
        </dl>
      )}
      {used.length === 0 ? <p className="text-xs text-text-muted">{t('panelEmpty')}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-text-muted"><th className="py-1.5 pr-3 font-normal">{t('panelPort')}</th><th className="py-1.5 pr-3 font-normal">{t('front')}</th><th className="py-1.5 pr-3 font-normal">{t('rear')}</th></tr></thead>
            <tbody>
              {used.map((n) => (
                <tr key={n} className="border-t border-border/50 align-top">
                  <td className="py-1.5 pr-3 font-mono text-text-primary">{n}</td><td className="py-1.5 pr-3">{end(n, 'port')}</td><td className="py-1.5 pr-3">{end(n, 'rear')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
