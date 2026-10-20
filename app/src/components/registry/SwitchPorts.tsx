'use client'

// Switch ports on the device page of a switch, live over SNMP (/api/switch/ports): link and speed, what is connected,
// the port name (stored on the switch, ifAlias), on/off, and its VLANs — one untagged (access) and any tagged (trunk).
// VLANs of the switch are listed above the table and can be created or removed. Everyone with access sees the table;
// changes are for admins and each one asks for confirmation.
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Power, PowerOff, Pencil, Check, X, Plus, Network, Trash2 } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import Modal from '@/components/Modal'

interface Port {
  port: number; name: string; enabled: boolean
  up: boolean | null; speedMbps: number | null; connected: string[]
  untagged: number | null; tagged: number[]
}
interface Vlan { id: number; name: string }
interface Data { configured: boolean; ports: Port[]; vlans?: Vlan[]; error?: string }

const speed = (m: number | null) => (m === null || m <= 0 ? '' : m >= 1000 ? `${m / 1000}G` : `${m}M`)

export default function SwitchPorts({ count, isAdmin }: { count: number; isAdmin: boolean }) {
  const t = useTranslations('switchPorts')
  const [data, setData] = useState<Data | null>(null)
  const [edit, setEdit] = useState<{ port: number; name: string } | null>(null)
  const [vlanEdit, setVlanEdit] = useState<{ port: Port; untagged: number | null; tagged: number[] } | null>(null)
  const [newVlan, setNewVlan] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const load = async () => {
    const r = await fetch(`/api/switch/ports?count=${count}`, { cache: 'no-store' })
    setData(await r.json().catch(() => ({ configured: true, ports: [], error: `HTTP ${r.status}` })))
  }
  useEffect(() => { queueMicrotask(() => { void load() }) }, [count]) // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (url: string, method: string, body?: unknown) => {
    setBusy(true); setErr(null)
    try {
      const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      if (!r.ok) { setErr((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`); return false }
      await load(); return true
    } finally { setBusy(false) }
  }
  const vlanName = (id: number) => data?.vlans?.find(v => v.id === id)?.name ?? ''
  const label = (p: Port) => p.name || p.connected[0] || '—'

  const toggle = (p: Port) => {
    if (p.enabled && !confirm(t('confirmOff', { n: p.port, name: label(p) }))) return
    void send('/api/switch/ports', 'POST', { port: p.port, enabled: !p.enabled })
  }
  const saveVlans = async () => {
    if (!vlanEdit) return
    const desc = [vlanEdit.untagged !== null ? `${t('untagged')}: ${vlanEdit.untagged}` : '', vlanEdit.tagged.length ? `${t('tagged')}: ${vlanEdit.tagged.join(', ')}` : ''].filter(Boolean).join('; ') || '—'
    if (!confirm(t('confirmVlans', { n: vlanEdit.port.port, name: label(vlanEdit.port), v: desc }))) return
    if (await send('/api/switch/ports', 'POST', { port: vlanEdit.port.port, untagged: vlanEdit.untagged, tagged: vlanEdit.tagged })) setVlanEdit(null)
  }
  const removeVlan = (v: Vlan) => {
    if (!confirm(t('confirmDeleteVlan', { v: `${v.id} ${v.name}`.trim() }))) return
    void send(`/api/switch/vlans?id=${v.id}`, 'DELETE')
  }

  if (!data) return <section className="bg-surface border border-border rounded-xl p-4"><p className="text-xs text-text-muted">…</p></section>

  return (
    <section className="bg-surface border border-border rounded-xl p-4 space-y-3">
      <h2 className="text-sm font-medium text-text-primary flex items-center gap-1.5">{t('title')} <InfoHint text={t('hint')} guide="inventory-ports" /></h2>
      {!data.configured ? <p className="text-xs text-text-muted flex items-center gap-1.5">{t('notConfigured')} <InfoHint text={t('setup')} /></p> : (
        <>
          {(data.error || err) && <p role="alert" className="text-xs text-red-400">{t('failed', { e: err ?? data.error ?? '' })}</p>}

          {/* the switch's VLANs */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-text-muted mr-1">VLAN</span>
            {(data.vlans ?? []).map(v => (
              <span key={v.id} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-text-primary">
                <span className="font-mono">{v.id}</span>{v.name && <span className="text-text-muted">{v.name}</span>}
                {isAdmin && v.id !== 1 && <button type="button" disabled={busy} onClick={() => removeVlan(v)} className="text-text-muted hover:text-red-400" aria-label={t('deleteVlan', { v: v.id })} title={t('deleteVlan', { v: v.id })}><Trash2 size={11} /></button>}
              </span>
            ))}
            {isAdmin && (newVlan ? (
              <form onSubmit={async e => { e.preventDefault(); if (await send('/api/switch/vlans', 'POST', { id: Number(newVlan.id), name: newVlan.name })) setNewVlan(null) }} className="flex flex-wrap items-center gap-1.5">
                <input className="input-field py-1 text-xs w-20" inputMode="numeric" placeholder="10" aria-label={t('vlanId')} value={newVlan.id} onChange={e => setNewVlan({ ...newVlan, id: e.target.value })} />
                <input className="input-field py-1 text-xs w-36" maxLength={32} placeholder={t('vlanNamePh')} aria-label={t('vlanName')} value={newVlan.name} onChange={e => setNewVlan({ ...newVlan, name: e.target.value })} />
                <button type="submit" disabled={busy} className="p-1 text-accent" aria-label={t('save')} title={t('save')}><Check size={14} /></button>
                <button type="button" onClick={() => setNewVlan(null)} className="p-1 text-text-muted" aria-label={t('cancel')} title={t('cancel')}><X size={14} /></button>
              </form>
            ) : (
              <button type="button" onClick={() => setNewVlan({ id: '', name: '' })} className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-text-muted hover:text-text-primary"><Plus size={11} /> {t('newVlan')}</button>
            ))}
            <InfoHint text={t('vlanHint')} />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-text-muted border-b border-border/60">
                <th className="py-1.5 pr-3 font-medium">{t('port')}</th>
                <th className="py-1.5 pr-3 font-medium">{t('link')}</th>
                <th className="py-1.5 pr-3 font-medium">{t('name')}</th>
                <th className="py-1.5 pr-3 font-medium">{t('connected')}</th>
                <th className="py-1.5 pr-3 font-medium">VLAN</th>
                <th />
              </tr></thead>
              <tbody>
                {data.ports.map(p => (
                  <tr key={p.port} className="border-b border-border/30 align-top">
                    <td className="py-1.5 pr-3 font-mono text-text-primary">{p.port}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {!p.enabled ? <span className="text-text-muted">{t('off')}</span>
                        : <span className="inline-flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${p.up ? 'status-dot-up' : 'status-dot-idle'}`} /><span className={p.up ? 'text-text-primary' : 'text-text-muted'}>{p.up ? speed(p.speedMbps) || t('up') : t('down')}</span></span>}
                    </td>
                    <td className="py-1.5 pr-3">
                      {edit?.port === p.port ? (
                        <form onSubmit={async e => { e.preventDefault(); if (await send('/api/switch/ports', 'POST', { port: p.port, name: edit.name })) setEdit(null) }} className="flex items-center gap-1">
                          <input className="input-field py-1 text-xs" value={edit.name} maxLength={64} autoFocus placeholder={t('namePh')} onChange={e => setEdit({ ...edit, name: e.target.value })} />
                          <button type="submit" disabled={busy} className="p-1 text-accent" aria-label={t('save')} title={t('save')}><Check size={14} /></button>
                          <button type="button" onClick={() => setEdit(null)} className="p-1 text-text-muted" aria-label={t('cancel')} title={t('cancel')}><X size={14} /></button>
                        </form>
                      ) : <span className="text-text-primary">{p.name || <span className="text-text-muted">—</span>}</span>}
                    </td>
                    <td className="py-1.5 pr-3 text-text-muted max-w-[220px]"><span className="line-clamp-2">{p.connected.join(', ') || '—'}</span></td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {p.untagged !== null && <span className="inline-flex items-center rounded border border-accent/40 px-1.5 text-text-primary" title={`${t('untagged')} · ${vlanName(p.untagged)}`}>{p.untagged}</span>}
                      {p.tagged.map(id => <span key={id} className="ml-1 inline-flex items-center rounded border border-dashed border-border px-1.5 text-text-muted" title={`${t('tagged')} · ${vlanName(id)}`}>{id}T</span>)}
                      {p.untagged === null && p.tagged.length === 0 && <span className="text-text-muted">—</span>}
                    </td>
                    <td className="py-1 text-right whitespace-nowrap">
                      {isAdmin && (
                        <>
                          <button type="button" onClick={() => setEdit({ port: p.port, name: p.name })} className="p-1.5 text-text-muted hover:text-text-primary" aria-label={t('rename')} title={t('rename')}><Pencil size={14} /></button>
                          <button type="button" onClick={() => setVlanEdit({ port: p, untagged: p.untagged, tagged: p.tagged })} className="p-1.5 text-text-muted hover:text-text-primary" aria-label={t('vlanFor', { n: p.port })} title={t('vlanFor', { n: p.port })}><Network size={14} /></button>
                          <button type="button" disabled={busy} onClick={() => toggle(p)} className={`p-1.5 ${p.enabled ? 'text-text-muted hover:text-red-400' : 'text-accent hover:opacity-80'}`}
                            aria-label={t(p.enabled ? 'turnOff' : 'turnOn')} title={t(p.enabled ? 'turnOff' : 'turnOn')}>{p.enabled ? <PowerOff size={14} /> : <Power size={14} />}</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {vlanEdit && (
        <Modal onClose={busy ? undefined : () => setVlanEdit(null)} label={t('vlanFor', { n: vlanEdit.port.port })} className="w-full max-w-md bg-surface border border-border rounded-lg p-5 space-y-4">
          <h3 className="text-text-primary text-base">{t('vlanFor', { n: vlanEdit.port.port })} <span className="text-xs text-text-muted">{label(vlanEdit.port)}</span></h3>
          <label className="block text-xs">
            <span className="text-text-muted">{t('untagged')} <span className="text-text-muted">| {t('untaggedHint')}</span></span>
            <select className="input-field mt-1 text-xs" value={vlanEdit.untagged ?? ''} onChange={e => {
              const u = e.target.value === '' ? null : Number(e.target.value)
              setVlanEdit({ ...vlanEdit, untagged: u, tagged: vlanEdit.tagged.filter(x => x !== u) })
            }}>
              <option value="">{t('none')}</option>
              {(data.vlans ?? []).map(v => <option key={v.id} value={v.id}>{v.id}{v.name ? ` · ${v.name}` : ''}</option>)}
            </select>
          </label>
          <fieldset className="text-xs">
            <legend className="text-text-muted">{t('tagged')} <span className="text-text-muted">| {t('taggedHint')}</span></legend>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {(data.vlans ?? []).filter(v => v.id !== vlanEdit.untagged).map(v => (
                <label key={v.id} className="flex items-center gap-1.5 text-text-primary">
                  <input type="checkbox" checked={vlanEdit.tagged.includes(v.id)} onChange={e => setVlanEdit({ ...vlanEdit, tagged: e.target.checked ? [...vlanEdit.tagged, v.id] : vlanEdit.tagged.filter(x => x !== v.id) })} />
                  {v.id}{v.name ? ` · ${v.name}` : ''}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setVlanEdit(null)} disabled={busy} className="px-3 py-1.5 border border-border text-text-muted text-xs rounded">{t('cancel')}</button>
            <button type="button" onClick={saveVlans} disabled={busy} className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-xs rounded">{t('save')}</button>
          </div>
        </Modal>
      )}
    </section>
  )
}
