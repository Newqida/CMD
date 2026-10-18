import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { ArrowLeft } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { TEMPLATES } from '@/lib/devices'

export const dynamic = 'force-dynamic'

// /inventory/rack/<id> — the rack by U, front and rear, like NetBox: each device of the registry on its
// positions (height from its template, 1U without one). Overlapping devices are marked.
interface Placed { id: number; name: string; role: string; status: string; top: number; units: number; face: string | null; clash: boolean }

export default async function RackPage(props: { params: Promise<{ id: string }> }) {
  const t = await getTranslations('registry')
  const id = Number((await props.params).id)
  if (!Number.isSafeInteger(id)) notFound()
  const rack = await prisma.rack.findUnique({ where: { id }, include: { location: true, devices: { orderBy: { positionU: 'desc' } } } })
  if (!rack) notFound()

  const units = (tpl: string | null) => (tpl && TEMPLATES[tpl]?.units) || 1
  const placed: Placed[] = rack.devices.filter((d) => d.positionU !== null).map((d) => ({
    id: d.id, name: d.name, role: d.role, status: d.status, face: d.face,
    units: units(d.templateId), top: (d.positionU as number) + units(d.templateId) - 1, clash: false,
  }))
  // positionU is the lowest unit a device takes; two devices on the same face sharing a unit clash
  for (const a of placed) for (const b of placed) {
    if (a === b) continue
    const sameFace = !a.face || !b.face || a.face === b.face
    if (sameFace && a.top - a.units + 1 <= b.top && b.top - b.units + 1 <= a.top) a.clash = true
  }
  const unplaced = rack.devices.filter((d) => d.positionU === null)

  const column = (face: 'front' | 'rear') => {
    const rows: React.ReactNode[] = []
    for (let u = rack.heightU; u >= 1; ) {
      const d = placed.find((p) => p.top === u && (!p.face || p.face === face))
      if (d) {
        rows.push(
          <div key={u} className="flex" style={{ height: d.units * 22 }}>
            <span className="w-8 shrink-0 text-right pr-1.5 text-[10px] text-text-muted tabular-nums leading-[22px]">{u}</span>
            <Link href={`/inventory/${d.id}`} className={`flex-1 rounded-sm border px-2 flex items-center text-xs truncate transition-colors ${d.clash ? 'border-red-400 bg-red-500/10 text-red-300' : d.face && d.face !== face ? 'border-border/60 bg-hover/5 text-text-muted' : 'border-accent/40 bg-accent/10 text-text-primary hover:bg-accent/20'}`}>
              {d.name}<span className="ml-auto text-text-muted">{t(`v.${d.role}` as 'v.server')}</span>
            </Link>
          </div>,
        )
        u -= d.units
      } else {
        rows.push(
          <div key={u} className="flex h-[22px]">
            <span className="w-8 shrink-0 text-right pr-1.5 text-[10px] text-text-muted/60 tabular-nums leading-[22px]">{u}</span>
            <span className="flex-1 border-b border-dashed border-border/40" aria-label={t('freeU')} />
          </div>,
        )
        u -= 1
      }
    }
    return (
      <div className="bg-surface border border-border rounded-lg p-3 flex-1 min-w-[260px]">
        <div className="text-xs text-text-muted uppercase tracking-wide mb-2">{t(face)}</div>
        <div className="space-y-px">{rows}</div>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-4xl">
      <Link href="/inventory" className="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-text-primary"><ArrowLeft size={14} /> {t('backToList')}</Link>
      <header>
        <h1 className="text-xl text-text-primary">{rack.name}</h1>
        <p className="text-xs text-text-muted">{rack.location.name} · {rack.heightU}U</p>
      </header>
      <div className="flex flex-wrap gap-4">{column('front')}{column('rear')}</div>
      {unplaced.length > 0 && (
        <section className="bg-surface border border-border rounded-lg p-3">
          <div className="text-xs text-text-muted uppercase tracking-wide mb-2">{t('unplaced')}</div>
          <ul className="flex flex-wrap gap-2">
            {unplaced.map((d) => <li key={d.id}><Link href={`/inventory/${d.id}`} className="text-xs text-text-primary hover:text-accent">{d.name}</Link></li>)}
          </ul>
        </section>
      )}
    </div>
  )
}
