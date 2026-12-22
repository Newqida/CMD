'use client'

// A device of the registry, read like documentation: what it is and where it stands, its interfaces with the
// cable and the far end of each, its components (disks by bay, PSUs…), notes and the journal.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ArrowLeft, Pencil, Trash2, Plus, Cable as CableIcon, Unplug, Activity, Network, Server } from 'lucide-react'
import EntityForm from '@/components/registry/EntityForm'
import CableForm from '@/components/registry/CableForm'
import PatchPorts from '@/components/registry/PatchPorts'
import SwitchPorts from '@/components/registry/SwitchPorts'
import DeviceMonitoring from '@/components/registry/DeviceMonitoring'
import { TEMPLATES } from '@/lib/devices'
import type { PathPort } from '@/lib/registry/cablePath'
import { call, listUrl, useJson, type DeviceRow, type LocationRow, type RackRow } from '@/components/registry/api'
import type { Entity } from '@/lib/registry/fields'

type Role = 'viewer' | 'editor' | 'admin'
interface Far { id: number; name: string; device: { id: number; name: string; slug: string } }
interface CableEnd { id: number; kind: string; label: string | null; status: string; source: string; lengthM: number | null }
interface Iface {
  id: number; name: string; systemName: string | null; kind: string; mac: string | null; ips: string[]; vlan: number | null
  path?: PathPort[]
  cablesA: (CableEnd & { b: Far })[]; cablesB: (CableEnd & { a: Far })[]
}
interface Comp { id: number; kind: string; slot: string | null; manufacturer: string | null; model: string | null; serial: string | null; wwn: string | null; sizeBytes: number | null; status: string; notes: string | null }
interface Card {
  id: number; slug: string; name: string; role: string; status: string; templateId: string | null; manufacturer: string | null; model: string | null
  serial: string | null; assetTag: string | null; positionU: number | null; face: string | null; monitored: boolean; notes: string | null; tags: string[]
  locationId: number | null; rackId: number | null
  /** the switch a collector reads that this is: its live ports are on a page of their own */
  switchId: string | null
  /** CMD pings it, though nothing else about it is measured */
  pinged: boolean
  location: { id: number; name: string } | null; rack: { id: number; name: string } | null
  interfaces: Iface[]; components: Comp[]
  journal: { id: number; action: string; entityType: string; description: string; actor: string | null; createdAt: string }[]
}
type Rec = Record<string, unknown> & { id: number }

const size = (b: number | null) => b === null ? '' : b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b >= 1e9 ? `${Math.round(b / 1e9)} GB` : `${Math.round(b / 1e6)} MB`

export default function DeviceView({ id, role }: { id: number; role: Role }) {
  const t = useTranslations('registry')
  const canEdit = role !== 'viewer', isAdmin = role === 'admin'
  const router = useRouter()
  const { data: d, error, reload } = useJson<Card>(Number.isSafeInteger(id) ? `/api/registry/device-card/${id}` : null)
  const locs = useJson<LocationRow[]>(canEdit ? listUrl('location') : null)
  const racks = useJson<RackRow[]>(canEdit ? listUrl('rack') : null)
  // a device that reports through an agent has a dashboard of its own; the list of servers lives here, in the
  // registry, so this is where the way into it belongs
  // /api/servers answers site → locations → servers; it used to be locations → servers, and reading the old
  // shape took every device card down with it
  const servers = useJson<{ sites: { locations: { servers: { id: string; deviceId: number | null; hostname: string }[] }[] }[] }>('/api/servers')
  const serverId = (servers.data?.sites ?? [])
    .flatMap((s) => s.locations)
    .flatMap((l) => l.servers)
    .find((x) => x.deviceId === id || (d !== null && x.hostname === d.slug))?.id ?? null
  const [form, setForm] = useState<{ entity: Entity; record?: Rec } | null>(null)
  // who stands where, for the units of the rack in the form
  const neighbours = useJson<DeviceRow[]>(canEdit && form?.entity === 'device' ? listUrl('device') : null)
  const [cableFrom, setCableFrom] = useState<{ id?: number; name: string; kind?: string } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  async function remove(entity: Entity, rid: number, what: string) {
    if (!confirm(t('confirmDelete', { what }))) return
    const r = await call('DELETE', `/api/registry/${entity}/${rid}`)
    if (!r.ok) { setMsg(t('failed', { e: r.error })); return }
    if (entity === 'device') router.push('/inventory')
    else reload()
  }

  if (error) return <p role="alert" className="text-body text-red-400">{t('failed', { e: error })}</p>
  if (!d) return <p className="text-body text-text-muted">…</p>

  const where = d.rack ? (d.positionU ? t('inRack', { rack: d.rack.name, u: d.positionU }) : t('inRackNoU', { rack: d.rack.name })) : null
  // only what is filled in: empty fields are noise on the card (they stay in the edit form)
  const tplName = d.templateId && TEMPLATES[d.templateId] ? `${TEMPLATES[d.templateId].vendor} ${TEMPLATES[d.templateId].model}` : d.templateId
  const passport = ([
    [t('f.role'), t(`v.${d.role}` as 'v.server')], [t('f.status'), t(`v.${d.status}` as 'v.active')],
    [t('f.model'), [d.manufacturer, d.model].filter(Boolean).join(' ') || null], [t('f.templateId'), tplName],
    [t('f.serial'), d.serial], [t('f.assetTag'), d.assetTag],
  ] as [string, string | null][]).filter(([, v]) => v)
  const options = {
    locationId: (locs.data ?? []).map((l) => ({ id: l.id, label: l.name, parentId: l.parentId })),
    rackId: (racks.data ?? []).map((r) => ({ id: r.id, label: r.name, locationId: r.locationId, heightU: r.heightU })),
  }
  const ICON = 'p-1.5 text-text-muted hover:text-text-primary'

  return (
    <div className="space-y-4 max-w-5xl mx-auto w-full">
      <Link href="/inventory" className="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-text-primary"><ArrowLeft size={14} /> {t('backToList')}</Link>
      <header className="flex flex-wrap items-start gap-3">
        <div className="mr-auto">
          <h1 className="text-lg font-semibold text-text-primary">{d.name}</h1>
          <p className="text-xs text-text-muted">
            {[where ?? d.location?.name, d.face ? t(`v.${d.face}` as 'v.front') : null, d.monitored ? t('monitored') : d.pinged ? t('pinged') : t('notMonitored')].filter(Boolean).join(' · ')}
            {d.tags.length > 0 && <> · {d.tags.join(', ')}</>}
          </p>
        </div>
        {d.monitored && <Link href="/infrastructure" className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm border border-border text-xs text-text-muted hover:text-text-primary"><Activity size={14} /> {t('liveData')}</Link>}
        {d.switchId && <Link href={`/switches/${d.switchId}`} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm border border-accent/40 text-xs text-accent hover:bg-accent/10"><Network size={14} /> {t('switchDashboard')}</Link>}
        {serverId && <Link href={`/servers/${serverId}`} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm border border-border text-xs text-text-muted hover:text-text-primary"><Server size={14} /> {t('serverDashboard')}</Link>}
        {d.rack && <Link href={`/inventory/rack/${d.rack.id}`} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm border border-border text-xs text-text-muted hover:text-text-primary">{t('rackView')}</Link>}
        {canEdit && <button onClick={() => setForm({ entity: 'device', record: d as unknown as Rec })} className={ICON} aria-label={t('edit')} title={t('edit')}><Pencil size={14} /></button>}
        {isAdmin && <button onClick={() => remove('device', d.id, d.name)} className="p-1.5 text-text-muted hover:text-red-400" aria-label={t('delete')} title={t('delete')}><Trash2 size={14} /></button>}
      </header>
      {msg && <p role="alert" className="text-body text-red-400">{msg}</p>}

      <Section title={t('passport')}>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-2">
          {passport.map(([k, v]) => (
            <div key={k}><dt className="text-xs text-text-muted">{k}</dt><dd className="text-body text-text-primary font-mono break-all">{v || '—'}</dd></div>
          ))}
        </dl>
      </Section>

      {d.role === 'switch' && !d.switchId && (() => {
        const tpl = d.templateId ? TEMPLATES[d.templateId] : undefined
        const count = tpl && tpl.kind === 'switch' ? tpl.ports.count + tpl.uplinks.ports.length : 24
        return <SwitchPorts count={count} isAdmin={isAdmin} />
      })()}

      {d.role === 'patch' && (() => {
        const tpl = d.templateId ? TEMPLATES[d.templateId] : undefined
        const panel = tpl?.kind === 'patch' ? tpl : undefined
        const top = Math.max(0, ...d.interfaces.map((i) => Number(/^(?:port|rear)(\d+)$/i.exec(i.name)?.[1] ?? 0)))
        return (
          <Section title={t('panelPorts')}>
            <PatchPorts count={Math.max(panel ? panel.ports.count + panel.sfp.length : 24, top)} fiber={new Set(panel?.sfp ?? [])} canEdit={canEdit}
              ports={d.interfaces.map((i) => ({ id: i.id, name: i.name, path: i.path ?? [], cable: i.cablesA[0] ?? i.cablesB[0] ?? null }))}
              onConnect={setCableFrom} onDisconnect={(cid) => void remove('cable', cid, t('e.cable'))} />
          </Section>
        )
      })()}

      {d.role !== 'patch' && <Section title={t('interfaces')} action={canEdit ? <button onClick={() => setForm({ entity: 'interface' })} className="inline-flex items-center gap-1 text-xs text-accent"><Plus size={12} /> {t('addInterface')}</button> : null}>
        {d.interfaces.length === 0 ? <p className="text-xs text-text-muted">{t('empty')}</p> : (
          <div className="overflow-x-auto"><table className="w-full text-body">
            <tbody>
              {d.interfaces.map((i) => {
                const c = i.cablesA[0] ? { ...i.cablesA[0], far: i.cablesA[0].b } : i.cablesB[0] ? { ...i.cablesB[0], far: i.cablesB[0].a } : null
                return (
                  <tr key={i.id} className="border-b border-border/50 align-top">
                    <td className="py-2 pr-3">
                      <div className="text-text-primary">{i.name} <span className="text-xs text-text-muted">{t(`v.${i.kind}` as 'v.ethernet')}{i.vlan !== null ? ` · VLAN ${i.vlan}` : ''}</span></div>
                      <div className="text-xs text-text-muted font-mono">{[i.systemName && i.systemName !== i.name ? t('inSystem', { name: i.systemName }) : null, i.mac, ...i.ips].filter(Boolean).join(' · ') || '—'}</div>
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {c ? (
                        <span className="inline-flex items-center gap-1.5">
                          <CableIcon size={12} className={c.status === 'planned' ? 'text-text-muted' : 'text-accent'} />
                          <Link href={`/inventory/${c.far.device.id}`} className="text-text-primary hover:text-accent">{t('to', { device: c.far.device.name, iface: c.far.name })}</Link>
                          {(i.path?.length ?? 0) > 2 && (() => { const e = i.path?.at(-1); return e && <Link href={`/inventory/${e.device.id}`} className="text-text-primary hover:text-accent">→ {e.device.name} · {e.name}</Link> })()}
                          <span className="text-text-muted">{[t(`v.${c.kind}` as 'v.copper'), c.label, c.lengthM ? `${c.lengthM} m` : null, t(`v.${c.status}` as 'v.connected'), t(`v.${c.source}` as 'v.manual')].filter(Boolean).join(' · ')}</span>
                          {canEdit && <button onClick={() => remove('cable', c.id, t('e.cable'))} className="p-1 text-text-muted hover:text-red-400" aria-label={t('delete')} title={t('delete')}><Unplug size={12} /></button>}
                        </span>
                      ) : canEdit ? (
                        <button onClick={() => setCableFrom(i)} className="inline-flex items-center gap-1 text-accent"><CableIcon size={12} /> {t('connect')}</button>
                      ) : <span className="text-text-muted">{t('noCable')}</span>}
                    </td>
                    {canEdit && (
                      <td className="py-2 text-right whitespace-nowrap">
                        <button onClick={() => setForm({ entity: 'interface', record: i as unknown as Rec })} className={ICON} aria-label={t('edit')} title={t('edit')}><Pencil size={14} /></button>
                        {isAdmin && <button onClick={() => remove('interface', i.id, i.name)} className="p-1.5 text-text-muted hover:text-red-400" aria-label={t('delete')} title={t('delete')}><Trash2 size={14} /></button>}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table></div>
        )}
      </Section>}

      {/* a patch panel has no electronics: nothing answers a ping and there are no parts */}
      {d.role !== 'patch' && <Section title={t('mon.title')}>
        <DeviceMonitoring device={{ id: d.id, name: d.name }} ips={Array.from(new Set(d.interfaces.flatMap((i) => i.ips.map((ip) => ip.replace(/\/\d+$/, '')))))} canEdit={canEdit} onCheck={reload} />
      </Section>}

      {d.role !== 'patch' && <Section title={t('components')} action={canEdit ? <button onClick={() => setForm({ entity: 'component' })} className="inline-flex items-center gap-1 text-xs text-accent"><Plus size={12} /> {t('addComponent')}</button> : null}>
        {d.components.length === 0 ? <p className="text-xs text-text-muted">{t('empty')}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-body">
              <thead>
                <tr className="text-left text-xs text-text-muted">
                  <th className="py-1.5 pr-3 font-normal">{t('f.slot')}</th><th className="py-1.5 pr-3 font-normal">{t('f.kind')}</th>
                  <th className="py-1.5 pr-3 font-normal">{t('f.model')}</th><th className="py-1.5 pr-3 font-normal">{t('f.serial')}</th>
                  <th className="py-1.5 pr-3 font-normal">{t('f.status')}</th>{canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {d.components.map((c) => (
                  <tr key={c.id} className="border-t border-border/50">
                    <td className="py-1.5 pr-3 text-text-primary">{c.slot ?? '—'}</td>
                    <td className="py-1.5 pr-3 text-text-muted text-xs">{t(`v.${c.kind}` as 'v.disk')}</td>
                    <td className="py-1.5 pr-3 text-text-primary text-xs">{[c.manufacturer, c.model, size(c.sizeBytes)].filter(Boolean).join(' ') || '—'}</td>
                    <td className="py-1.5 pr-3 text-text-muted text-xs font-mono">{c.serial ?? c.wwn ?? '—'}</td>
                    <td className="py-1.5 pr-3 text-xs"><span className={c.status === 'failed' ? 'text-red-400' : c.status === 'removed' ? 'text-text-muted line-through' : 'text-text-muted'}>{t(`v.${c.status}` as 'v.active')}</span></td>
                    {canEdit && (
                      <td className="py-1.5 text-right whitespace-nowrap">
                        <button onClick={() => setForm({ entity: 'component', record: c as unknown as Rec })} className={ICON} aria-label={t('edit')} title={t('edit')}><Pencil size={14} /></button>
                        {isAdmin && <button onClick={() => remove('component', c.id, c.serial ?? c.slot ?? t('e.component'))} className="p-1.5 text-text-muted hover:text-red-400" aria-label={t('delete')} title={t('delete')}><Trash2 size={14} /></button>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>}

      {d.notes && <Section title={t('notes')}><p className="text-body text-text-primary whitespace-pre-wrap">{d.notes}</p></Section>}

      <Section title={t('journal')}>
        {d.journal.length === 0 ? <p className="text-xs text-text-muted">{t('journalEmpty')}</p> : (
          <ul className="space-y-1">
            {d.journal.map((j) => (
              <li key={j.id} className="text-xs text-text-muted">
                <span className="tabular-nums">{new Date(j.createdAt).toLocaleString()}</span> · {j.actor ?? '—'} · {j.action === 'rollback' ? t('rollback') : t(`v.${j.action}` as 'v.create')} <span className="text-text-primary">{j.description}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {form && (
        <EntityForm entity={form.entity} record={form.record} options={options} onClose={() => setForm(null)} onSaved={reload}
          devices={neighbours.data ?? []} fixed={form.entity === 'device' ? {} : { deviceId: d.id }} />
      )}
      {cableFrom && <CableForm from={{ ...cableFrom, deviceId: d.id }} onClose={() => setCableFrom(null)} onSaved={reload} />}
    </div>
  )
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="bg-surface border border-border rounded-lg p-4">
      <div className="flex items-center mb-3">
        <h2 className="text-sm font-medium text-text-primary mr-auto">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
