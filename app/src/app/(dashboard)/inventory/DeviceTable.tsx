'use client'

// The devices of Inventory as a table. The columns stand in the order this person put them: a heading is dragged onto
// another one, or moved with Shift and the arrow keys; the order stays in this browser.
import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { GripVertical, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import { TEMPLATES } from '@/lib/devices'
import type { DeviceRow } from '@/components/registry/api'

const COLUMNS = ['name', 'role', 'model', 'serial', 'where', 'status'] as const
type Column = (typeof COLUMNS)[number]
const ORDER_KEY = 'inventory.columns'
/** on a narrow screen these give way */
const HIDE: Partial<Record<Column, string>> = { model: 'hidden md:table-cell', serial: 'hidden lg:table-cell' }

const readOrder = (): Column[] => {
  try {
    const kept = (JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]') as string[]).filter((c): c is Column => (COLUMNS as readonly string[]).includes(c))
    return [...new Set([...kept, ...COLUMNS])]
  } catch { return [...COLUMNS] }
}

export default function DeviceTable({ devices, where, canEdit, isAdmin, onEdit, onDelete }: {
  devices: DeviceRow[]; where: (d: DeviceRow) => ReactNode; canEdit: boolean; isAdmin: boolean
  onEdit: (d: DeviceRow) => void; onDelete: (d: DeviceRow) => void
}) {
  const t = useTranslations('registry')
  const [order, setOrder] = useState<Column[]>([...COLUMNS])
  const [held, setHeld] = useState<Column | null>(null)
  const [over, setOver] = useState<Column | null>(null)
  useEffect(() => { queueMicrotask(() => setOrder(readOrder())) }, [])
  const keep = (next: Column[]) => {
    setOrder(next)
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(next)) } catch { /* no storage: until the page is left */ }
  }
  /** `c` takes the place of `to`; the ones between move up */
  const moveTo = (c: Column, to: Column) => {
    if (c === to) return
    const at = order.indexOf(to), rest = order.filter((x) => x !== c)
    rest.splice(at, 0, c)
    keep(rest)
  }
  const label: Record<Column, string> = { name: t('f.name'), role: t('f.role'), model: t('f.model'), serial: t('f.serial'), where: t('where'), status: t('f.status') }
  const cell: Record<Column, (d: DeviceRow) => ReactNode> = {
    name: (d) => (
      <>
        <Link href={`/inventory/${d.id}`} className="text-text-primary hover:text-accent">{d.name}</Link>
        <div className="text-xs text-text-muted font-mono">{d.slug}{d.tags.length ? ` · ${d.tags.join(', ')}` : ''}</div>
      </>
    ),
    role: (d) => t(`v.${d.role}` as 'v.server'),
    // a device entered by its template alone is that model
    model: (d) => { const tpl = d.templateId ? TEMPLATES[d.templateId] : undefined; return [d.manufacturer, d.model].filter(Boolean).join(' ') || (tpl ? `${tpl.vendor} ${tpl.model}` : '—') },
    serial: (d) => <span className="font-mono text-xs">{d.serial ?? '—'}</span>,
    where: (d) => <span className="text-xs whitespace-nowrap">{where(d)}</span>,
    status: (d) => (
      <span className="inline-flex items-center gap-1.5 text-xs">
        <span className={`w-1.5 h-1.5 rounded-full ${d.status === 'active' ? 'status-dot-up' : d.status === 'offline' ? 'status-dot-down' : 'status-dot-idle'}`} />
        {t(`v.${d.status}` as 'v.active')}
        {d.monitored && <span className="text-accent" title={t('monitored')}>●</span>}
      </span>
    ),
  }
  const moved = order.some((c, i) => c !== COLUMNS[i])
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-body">
        <thead>
          <tr className="text-left text-xs text-text-muted border-b border-border">
            {order.map((c, i) => (
              <th key={c} scope="col" draggable tabIndex={0} title={t('columnHint')} aria-label={`${label[c]}. ${t('columnHint')}`}
                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c); setHeld(c) }}
                onDragOver={(e) => { if (held) { e.preventDefault(); setOver(c) } }}
                onDrop={(e) => { e.preventDefault(); if (held) moveTo(held, c); setHeld(null); setOver(null) }}
                onDragEnd={() => { setHeld(null); setOver(null) }}
                onKeyDown={(e) => {
                  const by = e.shiftKey && e.key === 'ArrowLeft' ? -1 : e.shiftKey && e.key === 'ArrowRight' ? 1 : 0
                  if (by && order[i + by]) { e.preventDefault(); moveTo(c, order[i + by]) }
                }}
                className={`group cursor-grab select-none px-3 py-2 font-normal active:cursor-grabbing ${HIDE[c] ?? ''} ${held === c ? 'opacity-40' : ''} ${over === c && held !== c ? 'bg-accent/10 text-accent' : ''}`}>
                <span className="inline-flex items-center gap-1">{label[c]}<GripVertical size={11} className="opacity-0 transition-opacity group-hover:opacity-70 group-focus:opacity-70" aria-hidden /></span>
              </th>
            ))}
            {(canEdit || moved) && (
              <th className="px-3 py-2 text-right">{moved && <button type="button" onClick={() => keep([...COLUMNS])} className="p-1 text-text-muted hover:text-text-primary" aria-label={t('columnsReset')} title={t('columnsReset')}><RotateCcw size={12} /></button>}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {devices.map((d) => (
            <tr key={d.id} className="border-b border-border/50 hover:bg-hover/5">
              {order.map((c) => <td key={c} className={`px-3 py-2 text-text-muted ${HIDE[c] ?? ''}`}>{cell[c](d)}</td>)}
              {(canEdit || moved) && (
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {canEdit && <button onClick={() => onEdit(d)} className="p-1.5 text-text-muted hover:text-text-primary" aria-label={t('edit')} title={t('edit')}><Pencil size={14} /></button>}
                  {isAdmin && <button onClick={() => onDelete(d)} className="p-1.5 text-text-muted hover:text-red-400" aria-label={t('delete')} title={t('delete')}><Trash2 size={14} /></button>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
