'use client'

// Inventory — the equipment registry (docs/INVENTORY-PLAN.md): locations with their racks on the left,
// devices on the right with filters and search (name, serial, MAC, IP), and what discovery found. A picked
// place is drawn beside the list — its racks and what stands under them (LocationPanel); the drawing can be
// switched off above, and the choice stays in this browser. Places only agents report from are in the tree too.
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Download, Building2, Server, Search, Pencil, Trash2, LayoutPanelTop, PanelRight, MapPin } from 'lucide-react'
import EntityForm, { type RefOptions } from '@/components/registry/EntityForm'
import { call, listUrl, useJson, type DeviceRow, type InterfaceRow, type LocationRow, type RackRow } from '@/components/registry/api'
import { DEVICE_ROLES, DEVICE_STATUSES, type Entity } from '@/lib/registry/fields'
import LocationPanel from '@/components/registry/LocationPanel'
import FoundServers, { presetOf } from '@/components/registry/FoundServers'
import type { InfraLocation } from '@/lib/infraLocations'
import RegistryDiscovery from './RegistryDiscovery'
import RegistryImport from './RegistryImport'

type Role = 'viewer' | 'editor' | 'admin'
type Pick = { kind: 'all' } | { kind: 'none' } | { kind: 'location'; id: number } | { kind: 'rack'; id: number } | { kind: 'place'; key: string }
const VIEW_KEY = 'inventory.rackView'
type Tab = 'devices' | 'discovered'

const BTN = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm border border-border text-xs text-text-muted hover:text-text-primary hover:border-accent/40 transition-colors'
const SEL = 'bg-background border border-border rounded-sm px-2 py-1.5 text-xs text-text-primary'

export default function RegistryView({ role }: { role: Role }) {
  const t = useTranslations('registry')
  const canEdit = role !== 'viewer', isAdmin = role === 'admin'
  const locs = useJson<LocationRow[]>(listUrl('location'))
  const racks = useJson<RackRow[]>(listUrl('rack'))
  const devs = useJson<DeviceRow[]>(listUrl('device'))
  const ifaces = useJson<InterfaceRow[]>(listUrl('interface'))
  const places = useJson<InfraLocation[]>('/api/registry/places')
  const [tab, setTab] = useState<Tab>('devices')
  const tp = useTranslations('registry.place')
  const [rackView, setRackView] = useState(true)
  useEffect(() => {
    queueMicrotask(() => { try { setRackView(localStorage.getItem(VIEW_KEY) !== 'off') } catch { /* no storage: on */ } })
  }, [])
  const toggleView = () => {
    const next = !rackView
    setRackView(next)
    try { localStorage.setItem(VIEW_KEY, next ? 'on' : 'off') } catch { /* ignore */ }
  }
  const tt = useTranslations('templates')
  const [pick, setPick] = useState<Pick>({ kind: 'all' })
  const [q, setQ] = useState('')
  const [roleF, setRoleF] = useState('')
  const [statusF, setStatusF] = useState('')
  const [tagF, setTagF] = useState('')
  const [monOnly, setMonOnly] = useState(false)
  const [form, setForm] = useState<{ entity: Entity; record?: Record<string, unknown> & { id: number }; preset?: Record<string, unknown>; agentId?: string } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const reloadAll = () => { locs.reload(); racks.reload(); devs.reload(); ifaces.reload(); places.reload() }

  const locations = useMemo(() => locs.data ?? [], [locs.data])
  const rackList = useMemo(() => racks.data ?? [], [racks.data])
  const devices = useMemo(() => devs.data ?? [], [devs.data])

  // a location and everything inside it (sub-locations, their racks)
  const subtree = useMemo(() => {
    const kids = new Map<number | null, number[]>()
    for (const l of locations) kids.set(l.parentId, [...(kids.get(l.parentId) ?? []), l.id])
    return (id: number) => { const out = new Set<number>(); const walk = (x: number) => { out.add(x); (kids.get(x) ?? []).forEach(walk) }; walk(id); return out }
  }, [locations])

  // search also over interfaces: MAC and IP
  const ifaceText = useMemo(() => {
    const m = new Map<number, string>()
    for (const i of ifaces.data ?? []) m.set(i.deviceId, `${m.get(i.deviceId) ?? ''} ${i.mac ?? ''} ${i.ips.join(' ')}`)
    return m
  }, [ifaces.data])

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const inLoc = pick.kind === 'location' ? subtree(pick.id) : null
    return devices.filter((d) => {
      if (pick.kind === 'place') return false   // a place only agents report from holds no registry device
      if (pick.kind === 'none' && (d.locationId !== null || d.rackId !== null)) return false
      if (pick.kind === 'rack' && d.rackId !== pick.id) return false
      if (inLoc && !(d.locationId !== null && inLoc.has(d.locationId))) return false
      if (roleF && d.role !== roleF) return false
      if (statusF && d.status !== statusF) return false
      if (tagF && !d.tags.includes(tagF)) return false
      if (monOnly && !d.monitored) return false
      if (!needle) return true
      return `${d.name} ${d.slug} ${d.serial ?? ''} ${d.assetTag ?? ''} ${d.model ?? ''} ${ifaceText.get(d.id) ?? ''}`.toLowerCase().includes(needle)
    })
  }, [devices, pick, q, roleF, statusF, tagF, monOnly, subtree, ifaceText])

  const tags = useMemo(() => Array.from(new Set(devices.flatMap((d) => d.tags))).sort(), [devices])
  const rackName = (id: number | null) => rackList.find((r) => r.id === id)?.name
  const locName = (id: number | null) => locations.find((l) => l.id === id)?.name

  const options: RefOptions = {
    parentId: locations.map((l) => ({ id: l.id, label: l.name })),
    locationId: locations.map((l) => ({ id: l.id, label: l.name })),
    rackId: rackList.map((r) => ({ id: r.id, label: `${r.name} · ${locName(r.locationId) ?? ''}` })),
  }

  async function remove(entity: Entity, id: number, what: string) {
    if (!confirm(t('confirmDelete', { what }))) return
    const r = await call('DELETE', `/api/registry/${entity}/${id}`)
    if (!r.ok) setMsg(t('failed', { e: r.error }))
    else { if ((pick.kind === 'location' || pick.kind === 'rack') && pick.id === id) setPick({ kind: 'all' }); reloadAll() }
  }

  async function importSite() {
    const r = await call<{ created: number }>('POST', '/api/registry/import/site')
    setMsg(r.ok ? t('importDone', { n: r.data.created }) : t('failed', { e: r.error }))
    reloadAll()
  }

  const loading = !locs.data || !racks.data || !devs.data
  const error = locs.error ?? racks.error ?? devs.error
  const tree = (parent: number | null, depth: number): React.ReactNode =>
    locations.filter((l) => l.parentId === parent).map((l) => (
      <li key={l.id}>
        <TreeRow depth={depth} active={pick.kind === 'location' && pick.id === l.id} onClick={() => setPick({ kind: 'location', id: l.id })}
          icon={<Building2 size={14} />} label={l.name} sub={t(`v.${l.kind}` as 'v.room')}
          onEdit={canEdit ? () => setForm({ entity: 'location', record: l as unknown as Record<string, unknown> & { id: number } }) : undefined}
          onDelete={isAdmin ? () => remove('location', l.id, l.name) : undefined} />
        <ul>
          {rackList.filter((r) => r.locationId === l.id).map((r) => (
            <li key={`r${r.id}`}>
              <TreeRow depth={depth + 1} active={pick.kind === 'rack' && pick.id === r.id} onClick={() => setPick({ kind: 'rack', id: r.id })}
                icon={<Server size={14} />} label={r.name} sub={`${r.heightU}U · ${t('devicesN', { n: r._count.devices })}`}
                href={`/inventory/rack/${r.id}`} hrefLabel={t('rackView')}
                onEdit={canEdit ? () => setForm({ entity: 'rack', record: r as unknown as Record<string, unknown> & { id: number } }) : undefined}
                onDelete={isAdmin ? () => remove('rack', r.id, r.name) : undefined} />
            </li>
          ))}
          {tree(l.id, depth + 1)}
        </ul>
      </li>
    ))

  // the place to draw for what is picked: a location, the location of a picked rack, or an agents' place
  const placeKey = pick.kind === 'location' ? `loc:${pick.id}`
    : pick.kind === 'rack' ? (() => { const l = rackList.find((r) => r.id === pick.id)?.locationId; return l ? `loc:${l}` : null })()
    : pick.kind === 'place' ? pick.key : pick.kind === 'none' ? 'agent:' : null
  const place = placeKey ? (places.data ?? []).find((p) => p.key === placeKey) ?? null : null
  const showPlace = rackView && place !== null
  // a device with no location of its own stands where the server it is says it stands
  const toldPlace = new Map((places.data ?? []).filter((p) => p.key.startsWith('agent:') && p.name)
    .flatMap((p) => p.machines.filter((m) => m.key.startsWith('dev:')).map((m) => [Number(m.key.slice(4)), p.name] as const)))
  // places nobody entered in the registry, known only because an agent reports from there
  const agentPlaces = (places.data ?? []).filter((p) => p.key.startsWith('agent:') && p.name)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" className="flex gap-1 mr-auto">
          {(['devices', 'discovered'] as Tab[]).map((x) => (
            <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
              className={`px-3 py-1.5 rounded-sm text-xs transition-colors ${tab === x ? 'bg-accent/10 text-accent border border-accent/30' : 'text-text-muted hover:text-text-primary border border-transparent'}`}>
              {t(x)}
            </button>
          ))}
        </div>
        <button type="button" onClick={toggleView} aria-pressed={rackView}
          className={`${BTN} ${rackView ? 'text-accent border-accent/40 bg-accent/10' : ''}`}>
          <PanelRight size={14} /> {rackView ? tp('rackViewOn') : tp('rackViewOff')}
        </button>
        <Link href="/inventory/templates" className={BTN}><LayoutPanelTop size={14} /> {tt('open')}</Link>
        <a href="/api/registry/export" download className={BTN}><Download size={14} /> {t('exportCsv')}</a>
        {canEdit && devices.length === 0 && !loading && <button onClick={importSite} className={BTN}>{t('importSite')}</button>}
        {canEdit && <RegistryImport isAdmin={isAdmin} onDone={reloadAll} onMessage={setMsg} />}
        {canEdit && <button onClick={() => setForm({ entity: 'location' })} className={BTN}><Plus size={14} /> {t('addLocation')}</button>}
        {/* with no registry location yet, a rack is made from a place agents name: open it, its panel has the button */}
        {canEdit && (locations.length > 0 || agentPlaces.length > 0) && <button onClick={() => {
          if (locations.length > 0) return setForm({ entity: 'rack' })
          setRackView(true); setPick({ kind: 'place', key: agentPlaces[0].key }); setMsg(t('rackFromPlace'))
        }} className={BTN}><Plus size={14} /> {t('addRack')}</button>}
        {canEdit && <button onClick={() => setForm({ entity: 'device' })} className={`${BTN} text-accent border-accent/30`}><Plus size={14} /> {t('addDevice')}</button>}
      </div>
      {msg && <div role="status" className="text-body text-text-muted bg-surface border border-border rounded-sm px-3 py-2">{msg}</div>}
      {error && <div role="alert" className="text-body text-red-400">{t('failed', { e: error })}</div>}

      {canEdit && places.data && !loading && (
        <FoundServers places={places.data} onPlace={(m, l) => setForm({ entity: 'device', preset: presetOf(m, l), agentId: m.found?.agentId })} />
      )}

      {tab === 'discovered' && <RegistryDiscovery canEdit={canEdit} isAdmin={isAdmin} onChange={reloadAll} />}

      {tab === 'devices' && (
        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4">
          <aside className="bg-surface border border-border rounded-lg p-3 space-y-4 self-start">
            <div>
              <div className="text-sm font-medium text-text-primary mb-2">{t('locations')}</div>
              <ul className="space-y-0.5">
                <li><TreeRow depth={0} active={pick.kind === 'all'} onClick={() => setPick({ kind: 'all' })} label={t('allLocations')} sub={t('devicesN', { n: devices.length })} /></li>
                {tree(null, 0)}
                {agentPlaces.map((p) => (
                  <li key={p.key}><TreeRow depth={0} active={pick.kind === 'place' && pick.key === p.key} onClick={() => setPick({ kind: 'place', key: p.key })}
                    icon={<MapPin size={14} className="text-text-muted" />} label={p.name} sub={t('fromAgents', { n: p.machines.length })} /></li>
                ))}
                {(devices.some((d) => d.locationId === null && d.rackId === null) || (places.data ?? []).some((p) => p.key === 'agent:')) && (
                  <li><TreeRow depth={0} active={pick.kind === 'none'} onClick={() => setPick({ kind: 'none' })} label={t('noLocation')} /></li>
                )}
              </ul>
            </div>
            {tags.length > 0 && (
              <div>
                <div className="text-sm font-medium text-text-primary mb-2">{t('tags')}</div>
                <div className="flex flex-wrap gap-1">
                  {tags.map((x) => (
                    <button key={x} onClick={() => setTagF(tagF === x ? '' : x)} aria-pressed={tagF === x}
                      className={`px-2 py-0.5 rounded-full text-xs border transition-colors ${tagF === x ? 'border-accent/50 text-accent' : 'border-border text-text-muted hover:text-text-primary'}`}>{x}</button>
                  ))}
                </div>
              </div>
            )}
          </aside>

          <div className="space-y-4 min-w-0">
          {/* the picked place drawn above its devices: racks front and rear, what stands beside them */}
          {showPlace && place && (
            <LocationPanel l={place} devices={devices} canEdit={canEdit} onChanged={reloadAll} onClose={() => setPick({ kind: 'all' })} />
          )}
          {pick.kind !== 'place' && <section className="bg-surface border border-border rounded-lg">
            <div className="flex flex-wrap items-center gap-2 p-3 border-b border-border">
              <label className="relative flex-1 min-w-[200px]">
                <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search')} aria-label={t('search')}
                  className="w-full bg-background border border-border rounded-sm pl-7 pr-2 py-1.5 text-xs text-text-primary" />
              </label>
              <select value={roleF} onChange={(e) => setRoleF(e.target.value)} aria-label={t('role')} className={SEL}>
                <option value="">{t('role')}: {t('any')}</option>
                {DEVICE_ROLES.map((r) => <option key={r} value={r}>{t(`v.${r}` as 'v.server')}</option>)}
              </select>
              <select value={statusF} onChange={(e) => setStatusF(e.target.value)} aria-label={t('status')} className={SEL}>
                <option value="">{t('status')}: {t('any')}</option>
                {DEVICE_STATUSES.map((s) => <option key={s} value={s}>{t(`v.${s}` as 'v.active')}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-xs text-text-muted">
                <input type="checkbox" checked={monOnly} onChange={(e) => setMonOnly(e.target.checked)} /> {t('monitoredOnly')}
              </label>
              <span className="text-xs text-text-muted ml-auto">{t('count', { n: shown.length, total: devices.length })}</span>
            </div>

            {loading ? <p className="p-4 text-body text-text-muted">…</p> : devices.length === 0 ? (
              <div className="p-6 space-y-1">
                <p className="text-body text-text-primary">{t('empty')}</p>
                <p className="text-xs text-text-muted">{t('emptyHint')}</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-body">
                  <thead>
                    <tr className="text-left text-xs text-text-muted border-b border-border">
                      <th className="px-3 py-2 font-normal">{t('f.name')}</th>
                      <th className="px-3 py-2 font-normal">{t('f.role')}</th>
                      <th className="px-3 py-2 font-normal hidden md:table-cell">{t('f.model')}</th>
                      <th className="px-3 py-2 font-normal hidden lg:table-cell">{t('f.serial')}</th>
                      <th className="px-3 py-2 font-normal">{t('where')}</th>
                      <th className="px-3 py-2 font-normal">{t('f.status')}</th>
                      {canEdit && <th className="px-3 py-2" />}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((d) => (
                      <tr key={d.id} className="border-b border-border/50 hover:bg-hover/5">
                        <td className="px-3 py-2">
                          <Link href={`/inventory/${d.id}`} className="text-text-primary hover:text-accent">{d.name}</Link>
                          <div className="text-xs text-text-muted font-mono">{d.slug}{d.tags.length ? ` · ${d.tags.join(', ')}` : ''}</div>
                        </td>
                        <td className="px-3 py-2 text-text-muted">{t(`v.${d.role}` as 'v.server')}</td>
                        <td className="px-3 py-2 text-text-muted hidden md:table-cell">{[d.manufacturer, d.model].filter(Boolean).join(' ') || '—'}</td>
                        <td className="px-3 py-2 text-text-muted font-mono text-xs hidden lg:table-cell">{d.serial ?? '—'}</td>
                        <td className="px-3 py-2 text-text-muted text-xs">
                          {d.rackId ? (d.positionU ? t('inRack', { rack: rackName(d.rackId) ?? '?', u: d.positionU }) : t('inRackNoU', { rack: rackName(d.rackId) ?? '?' })) : locName(d.locationId) ?? (toldPlace.get(d.id) ? <span title={t('placeByAgent')}>{toldPlace.get(d.id)} <span className="text-text-muted/70">· {t('byAgent')}</span></span> : '—')}
                        </td>
                        <td className="px-3 py-2 text-xs">
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${d.status === 'active' ? 'status-dot-up' : d.status === 'offline' ? 'status-dot-down' : 'status-dot-idle'}`} />
                            <span className="text-text-muted">{t(`v.${d.status}` as 'v.active')}</span>
                            {d.monitored && <span className="text-accent" title={t('monitored')}>●</span>}
                          </span>
                        </td>
                        {canEdit && (
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <button onClick={() => setForm({ entity: 'device', record: d as unknown as Record<string, unknown> & { id: number } })} className="p-1.5 text-text-muted hover:text-text-primary" aria-label={t('edit')} title={t('edit')}><Pencil size={14} /></button>
                            {isAdmin && <button onClick={() => remove('device', d.id, d.name)} className="p-1.5 text-text-muted hover:text-red-400" aria-label={t('delete')} title={t('delete')}><Trash2 size={14} /></button>}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>}
          </div>
        </div>
      )}

      {form && (
        <EntityForm entity={form.entity} record={form.record} preset={form.preset} options={options} onClose={() => setForm(null)} onSaved={reloadAll}
          fixed={form.agentId ? { agentId: form.agentId } : !form.record && form.entity === 'rack' && pick.kind === 'location' ? { locationId: pick.id } : !form.record && form.entity === 'device' && pick.kind === 'rack' ? { rackId: pick.id } : {}} />
      )}
    </div>
  )
}

function TreeRow({ depth, active, onClick, icon, label, sub, href, hrefLabel, onEdit, onDelete }: {
  depth: number; active: boolean; onClick: () => void; icon?: React.ReactNode; label: string; sub?: string
  href?: string; hrefLabel?: string; onEdit?: () => void; onDelete?: () => void
}) {
  const t = useTranslations('registry')
  return (
    <div className={`group flex items-center gap-1 rounded-sm ${active ? 'bg-accent/10' : 'hover:bg-hover/5'}`} style={{ paddingLeft: depth * 12 }}>
      <button onClick={onClick} aria-pressed={active} className={`flex-1 min-w-0 flex items-center gap-1.5 px-2 py-1 text-left text-xs ${active ? 'text-accent' : 'text-text-primary'}`}>
        {icon && <span className="text-text-muted shrink-0">{icon}</span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label}</span>
          {sub && <span className="block truncate text-[11px] text-text-muted">{sub}</span>}
        </span>
      </button>
      {href && <Link href={href} className="p-1 text-text-muted hover:text-text-primary opacity-60 group-hover:opacity-100" aria-label={hrefLabel} title={hrefLabel}><LayoutPanelTop size={12} /></Link>}
      {onEdit && <button onClick={onEdit} className="p-1 text-text-muted hover:text-text-primary opacity-60 group-hover:opacity-100" aria-label={t('edit')} title={t('edit')}><Pencil size={12} /></button>}
      {onDelete && <button onClick={onDelete} className="p-1 text-text-muted hover:text-red-400 opacity-60 group-hover:opacity-100" aria-label={t('delete')} title={t('delete')}><Trash2 size={12} /></button>}
    </div>
  )
}
