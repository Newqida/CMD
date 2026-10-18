'use client'

// A manual cable from one interface to an interface of any device: pick the device, then its free interface,
// then what the cable is. Used where discovery cannot know (patch panels, fiber, power, unmanaged switches).
import { useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import Modal from '@/components/Modal'
import { CABLE_KINDS, CABLE_STATUSES } from '@/lib/registry/fields'
import { call, listUrl, useJson, type DeviceRow } from './api'

interface IfaceWithCables { id: number; name: string; cablesA: unknown[]; cablesB: unknown[] }
const INPUT = 'w-full bg-background border border-border rounded px-2.5 py-1.5 text-body text-text-primary'

export default function CableForm({ from, onClose, onSaved }: { from: { id: number; name: string }; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('registry')
  const devices = useJson<DeviceRow[]>(listUrl('device'))
  const [deviceId, setDeviceId] = useState<number | null>(null)
  const ifaces = useJson<IfaceWithCables[]>(deviceId ? listUrl('interface', { deviceId }) : null)
  const [form, setForm] = useState({ b: '', kind: 'copper', status: 'connected', label: '', lengthM: '' })
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const r = await call('POST', '/api/registry/cable', {
      aInterfaceId: from.id, bInterfaceId: Number(form.b), kind: form.kind, status: form.status,
      label: form.label, lengthM: form.lengthM === '' ? null : Number(form.lengthM),
    })
    if (!r.ok) { setError(r.error); return }
    onSaved(); onClose()
  }

  const free = (ifaces.data ?? []).filter((i) => i.id !== from.id && i.cablesA.length + i.cablesB.length === 0)
  return (
    <Modal onClose={onClose} label={t('cableFor', { iface: from.name })} className="w-full max-w-lg bg-surface border border-border rounded-lg p-5">
      <form onSubmit={submit} className="space-y-3">
        <h2 className="text-text-primary text-base">{t('cableFor', { iface: from.name })}</h2>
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
              {free.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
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
          <button type="button" onClick={onClose} className="px-3 py-1.5 border border-border text-text-muted text-xs rounded hover:text-text-primary">{t('cancel')}</button>
          <button type="submit" className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded hover:bg-accent/20">{t('save')}</button>
        </div>
      </form>
    </Modal>
  )
}
