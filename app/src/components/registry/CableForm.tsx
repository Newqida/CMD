'use client'

// A manual cable from one interface to an interface of any device: pick the device, then its free interface,
// then what the cable is. Used where discovery cannot know (patch panels, fiber, power, unmanaged switches).
import { useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import Modal from '@/components/Modal'
import { CABLE_KINDS, CABLE_STATUSES } from '@/lib/registry/fields'
import { call, listUrl, useJson, type DeviceRow } from './api'
import { TEMPLATES } from '@/lib/devices'
import { modelPorts } from '@/lib/portNames'
import { useInventory } from '@/hooks/useInventory'

interface IfaceWithCables { id: number; name: string; cablesA: unknown[]; cablesB: unknown[] }
const INPUT = 'w-full bg-background border border-border rounded-sm px-2.5 py-1.5 text-body text-text-primary'

export default function CableForm({ from, onClose, onSaved }: { from: {
  /** absent — the port is known only from the model: it is recorded together with its first cable */
  id?: number; name: string; deviceId?: number; kind?: string
}; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('registry')
  const devices = useJson<DeviceRow[]>(listUrl('device'))
  const [deviceId, setDeviceId] = useState<number | null>(null)
  const ifaces = useJson<IfaceWithCables[]>(deviceId ? listUrl('interface', { deviceId }) : null)
  const [form, setForm] = useState({ b: '', kind: from.kind === 'sfp' ? 'fiber' : 'copper', status: 'connected', label: '', lengthM: '' })
  const [error, setError] = useState<string | null>(null)
  useInventory()   // registers the site's own templates, so their ports are known too

  async function submit(e: FormEvent) {
    e.preventDefault()
    let a = from.id
    if (a === undefined) {
      const made = await call('POST', '/api/registry/interface', { deviceId: from.deviceId, name: from.name, kind: from.kind ?? 'ethernet', ips: [] })
      if (!made.ok) { setError(made.error); return }
      a = (made.data as { id: number }).id
    }
    let b = Number(form.b)
    // a port known only from the device template gets its interface record now (named like discovery names it)
    if (form.b.startsWith('new:')) {
      const made = await call('POST', '/api/registry/interface', { deviceId, name: form.b.slice(4), kind: unrecorded.find((p) => p.name === form.b.slice(4))?.kind ?? 'ethernet', ips: [] })
      if (!made.ok) { setError(made.error); return }
      b = (made.data as { id: number }).id
    }
    const r = await call('POST', '/api/registry/cable', {
      aInterfaceId: a, bInterfaceId: b, kind: form.kind, status: form.status,
      label: form.label, lengthM: form.lengthM === '' ? null : Number(form.lengthM),
    })
    if (!r.ok) { setError(r.error); return }
    onSaved(); onClose()
  }

  const free = (ifaces.data ?? []).filter((i) => i.id !== from.id && i.cablesA.length + i.cablesB.length === 0)
  // ports of the device model (a switch, a router, a patch panel) that have no interface record yet
  const tpl = TEMPLATES[(devices.data ?? []).find((d) => d.id === deviceId)?.templateId ?? '']
  const known = new Set((ifaces.data ?? []).map((i) => i.name))
  const unrecorded = modelPorts(tpl).filter((p) => !known.has(p.name) && !known.has(p.was) && !(deviceId === from.deviceId && p.name === from.name))
  // a port of a panel is named by its side: "5 · front", "5 · back"
  const named = (n: string) => { const m = tpl?.kind === 'patch' ? /^(port|rear)(\d+)$/.exec(n) : null; return m ? `${m[2]} · ${t(m[1] === 'port' ? 'front' : 'rear')}` : n }
  const options = [...free.map((i) => ({ value: String(i.id), name: i.name })), ...unrecorded.map((p) => ({ value: `new:${p.name}`, name: p.name }))]
    .sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }))
  return (
    <Modal onClose={onClose} label={t('cableFor', { iface: from.name })} className="w-full max-w-lg bg-surface border border-border rounded-lg p-4 sm:p-5">
      <form onSubmit={submit} className="space-y-3">
        <h2 className="text-text-primary text-base font-medium">{t('cableFor', { iface: from.name })}</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-text-muted">{t('pickDevice')}
            <select value={deviceId ?? ''} onChange={(e) => { setDeviceId(e.target.value ? Number(e.target.value) : null); setForm((f) => ({ ...f, b: '' })) }} className={`${INPUT} mt-1`} required>
              <option value="">—</option>
              {(devices.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="text-xs text-text-muted">{t('pickInterface')}
            <select value={form.b} onChange={(e) => setForm((f) => ({ ...f, b: e.target.value }))} className={`${INPUT} mt-1`} required disabled={!deviceId}>
              <option value="">—</option>
              {options.map((o) => <option key={o.value} value={o.value}>{named(o.name)}</option>)}
            </select>
          </label>
          <label className="text-xs text-text-muted">{t('f.kind')}
            <select value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))} className={`${INPUT} mt-1`}>
              {CABLE_KINDS.map((k) => <option key={k} value={k}>{t(`v.${k}` as 'v.copper')}</option>)}
            </select>
          </label>
          <label className="text-xs text-text-muted">{t('f.status')}
            <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))} className={`${INPUT} mt-1`}>
              {CABLE_STATUSES.map((k) => <option key={k} value={k}>{t(`v.${k}` as 'v.connected')}</option>)}
            </select>
          </label>
          <label className="text-xs text-text-muted">{t('f.label')}
            <input value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} className={`${INPUT} mt-1`} />
          </label>
          <label className="text-xs text-text-muted">{t('f.lengthM')}
            <input value={form.lengthM} onChange={(e) => setForm((f) => ({ ...f, lengthM: e.target.value }))} inputMode="decimal" className={`${INPUT} mt-1`} />
          </label>
        </div>
        {error && <div role="alert" className="text-body text-red-400">{t('failed', { e: error })}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} className="px-3 py-1.5 border border-border text-text-muted text-xs rounded-sm hover:text-text-primary">{t('cancel')}</button>
          <button type="submit" className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded-sm hover:bg-accent/20">{t('save')}</button>
        </div>
      </form>
    </Modal>
  )
}
