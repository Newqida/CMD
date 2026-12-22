'use client'

// Inventory — the equipment registry (docs/INVENTORY-PLAN.md): locations with their racks on the left, on the right the
// devices with filters and search (name, serial, MAC, IP). A picked location lists its devices; a picked rack is drawn
// instead of the list (RackCard). Places only agents report from are in the tree too. Parts, ports and cables the
// machines tell of are recorded by themselves (lib/registry/discovery.ts); a new device is announced above the tree.
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Download, Building2, Server, Search, Pencil, Trash2, LayoutPanelTop, MapPin } from 'lucide-react'
import EntityForm, { type RefOptions } from '@/components/registry/EntityForm'
import { call, listUrl, useJson, type DeviceRow, type InterfaceRow, type LocationRow, type RackRow } from '@/components/registry/api'
import { DEVICE_ROLES, DEVICE_STATUSES, type Entity } from '@/lib/registry/fields'
import LocationPanel from '@/components/registry/LocationPanel'
import FoundServers, { presetOf } from '@/components/registry/FoundServers'
import type { InfraLocation } from '@/lib/infraLocations'
import RackCard from '@/components/registry/RackCard'
import DeviceTable from './DeviceTable'
import RegistryImport from './RegistryImport'

type Role = 'viewer' | 'editor' | 'admin'
type Pick = { kind: 'all' } | { kind: 'none' } | { kind: 'location'; id: number } | { kind: 'rack'; id: number } | { kind: 'place'; key: string }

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
      // a device in a rack stands where the rack stands
      const at = d.locationId ?? (d.rackId !== null ? rackList.find((r) => r.id === d.rackId)?.locationId ?? null : null)
      if (inLoc && !(at !== null && inLoc.has(at))) return false
      if (roleF && d.role !== roleF) return false
      if (statusF && d.status !== statusF) return false
      if (tagF && !d.tags.includes(tagF)) return false
      if (monOnly && !d.monitored) return false
      if (!needle) return true
      return `${d.name} ${d.slug} ${d.serial ?? ''} ${d.assetTag ?? ''} ${d.model ?? ''} ${ifaceText.get(d.id) ?? ''}`.toLowerCase().includes(needle)
    })
  }, [devices, rackList, pick, q, roleF, statusF, tagF, monOnly, subtree, ifaceText])

  const tags = useMemo(() => Array.from(new Set(devices.flatMap((d) => d.tags))).sort(), [devices])
  const rackName = (id: number | null) => rackList.find((r) => r.id === id)?.name
  const locName = (id: number | null) => locations.find((l) => l.id === id)?.name

  const options: RefOptions = {
    parentId: locations.map((l) => ({ id: l.id, label: l.name })),
    locationId: locations.map((l) => ({ id: l.id, label: l.name, parentId: l.parentId })),
    rackId: rackList.map((r) => ({ id: r.id, label: `${r.name} · ${locName(r.locationId) ?? ''}`, locationId: r.locationId, heightU: r.heightU })),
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

  // what is drawn: a rack, or a place agents name that Inventory has no location for yet
  const rack = pick.kind === 'rack' ? rackList.find((r) => r.id === pick.id) ?? null : null
  const place = pick.kind === 'place' ? (places.data ?? []).find((p) => p.key === pick.key) ?? null : null
  // a device with no location of its own stands where the server it is says it stands
  const toldPlace = new Map((places.data ?? []).filter((p) => p.key.startsWith('agent:') && p.name)
    .flatMap((p) => p.machines.filter((m) => m.key.startsWith('dev:')).map((m) => [Number(m.key.slice(4)), p.name] as const)))
  // places nobody entered in the registry, known only because an agent reports from there
  const agentPlaces = (places.data ?? []).filter((p) => p.key.startsWith('agent:') && p.name)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto" />
        <Link href="/inventory/templates" className={BTN}><LayoutPanelTop size={14} /> {tt('open')}</Link>
        <a href="/api/registry/export" download className={BTN}><Download size={14} /> {t('exportCsv')}</a>
        {canEdit && devices.length === 0 && !loading && <button onClick={importSite} className={BTN}>{t('importSite')}</button>}
        {canEdit && <RegistryImport isAdmin={isAdmin} onDone={reloadAll} onMessage={setMsg} />}
        {canEdit && <button onClick={() => setForm({ entity: 'location' })} className={BTN}><Plus size={14} /> {t('addLocation')}</button>}
        {/* with no registry location yet, a rack is made from a place agents name: open it, its panel has the button */}
        {canEdit && (locations.length > 0 || agentPlaces.length > 0) && <button onClick={() => {
          if (locations.length > 0) return setForm({ entity: 'rack' })
          setPick({ kind: 'place', key: agentPlaces[0].key }); setMsg(t('rackFromPlace'))
        }} className={BTN}><Plus size={14} /> {t('addRack')}</button>}
        {canEdit && <button onClick={() => setForm({ entity: 'device' })} className={`${BTN} text-accent border-accent/30`}><Plus size={14} /> {t('addDevice')}</button>}
      </div>
      {msg && <div role="status" className="text-body text-text-muted bg-surface border border-border rounded-sm px-3 py-2">{msg}</div>}
      {error && <div role="alert" className="text-body text-red-400">{t('failed', { e: error })}</div>}

      {canEdit && places.data && !loading && (
        <FoundServers places={places.data} onPlace={(m, l) => setForm({ entity: 'device', preset: presetOf(m, l), agentId: m.found?.agentId })} />
      )}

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
          {rack && <RackCard rack={rack} location={locName(rack.locationId) ?? ''} devices={devices} places={places.data ?? []} canEdit={canEdit} onChanged={reloadAll} onClose={() => setPick({ kind: 'location', id: rack.locationId })} />}
          {place && <LocationPanel l={place} canEdit={canEdit} onChanged={reloadAll} onClose={() => setPick({ kind: 'all' })} />}
          {pick.kind !== 'place' && pick.kind !== 'rack' && <section className="bg-surface border border-border rounded-lg">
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
              <DeviceTable devices={shown} canEdit={canEdit} isAdmin={isAdmin}
                onEdit={(d) => setForm({ entity: 'device', record: d as unknown as Record<string, unknown> & { id: number } })} onDelete={(d) => void remove('device', d.id, d.name)}
                where={(d) => (d.rackId ? (d.positionU ? t('inRack', { rack: rackName(d.rackId) ?? '?', u: d.positionU }) : t('inRackNoU', { rack: rackName(d.rackId) ?? '?' }))
                  : locName(d.locationId) ?? (toldPlace.get(d.id) ? <span title={t('placeByAgent')}>{toldPlace.get(d.id)} <span className="text-text-muted/70">· {t('byAgent')}</span></span> : '—'))} />
            )}
          </section>}
          </div>
        </div>

      {form && (
        <EntityForm entity={form.entity} record={form.record} options={options} devices={devices} onClose={() => setForm(null)} onSaved={reloadAll}
          preset={form.preset ?? (form.entity !== 'device' ? undefined : rack ? { rackId: rack.id, locationId: rack.locationId } : pick.kind === 'location' ? { locationId: pick.id } : undefined)}
          fixed={form.agentId ? { agentId: form.agentId } : !form.record && form.entity === 'rack' && pick.kind === 'location' ? { locationId: pick.id } : {}} />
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
