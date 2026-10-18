'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, X, AlertTriangle, Loader2, Info, Server } from 'lucide-react'
import Modal from '@/components/Modal'
import { useInventory } from '@/hooks/useInventory'

interface Template { volid: string; size: number; ctime: number }
interface TemplatesResp { templates: Template[]; storages?: string[]; nextVmid: number | null }

// LXC creation modal. Admin-only on the backend; the UI shows it anyway
// (a non-admin sees the form, but submit returns 403 — simple semantics).
export default function CreateCtModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [templates, setTemplates] = useState<Template[]>([])
  const [vmid, setVmid]         = useState<number>(200)
  const [hostname, setHostname] = useState('')
  const [template, setTemplate] = useState('')
  const [storage,  setStorage]  = useState('')
  const [storages, setStorages] = useState<string[]>([])
  const [cores,    setCores]    = useState(1)
  const [memoryMb, setMemoryMb] = useState(512)
  const [diskGb,   setDiskGb]   = useState(4)
  // networks of the site (inventory.json → vlans); 0 — untagged
  const vlans = useInventory()?.vlans ?? []
  const [vlan,     setVlan]     = useState<number>(0)
  const [ipCidr,   setIpCidr]   = useState('dhcp')
  const [gateway,  setGateway]  = useState('')
  const [password, setPassword] = useState('')
  const [start,    setStart]    = useState(false)

  const [busy, setBusy] = useState(false)
  const [err,  setErr]  = useState<string | null>(null)
  const [ok,   setOk]   = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/api/proxmox/templates')
        if (!res.ok) throw new Error(String(res.status))
        const j: TemplatesResp = await res.json()
        if (cancelled) return
        setTemplates(j.templates)
        setStorages(j.storages ?? [])
        if (j.storages?.length) setStorage((cur) => cur || j.storages![0])
        if (j.templates.length > 0) setTemplate(j.templates[0].volid)
        if (j.nextVmid) setVmid(j.nextVmid)
      } catch (e) {
        if (!cancelled) setErr(tu('msg.loadTemplatesErr', { e: (e as Error).message }))
      }
    })()
    return () => { cancelled = true }
  }, [open])

  if (!open) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null); setOk(null)
    try {
      const res = await fetch('/api/proxmox/vms/create', {
        method:  'POST',
        headers: { 'content-type': 'application/json' },
        body:    JSON.stringify({
          vmid, hostname,
          ostemplate: template,
          storage,
          cores, memoryMb, diskGb,
          vlan,
          ipCidr:  ipCidr === 'dhcp' ? undefined : ipCidr,
          gateway: gateway || undefined,
          password,
          start,
        }),
      })
      const j = await res.json()
      if (!res.ok) {
        setErr(j.error ?? String(res.status))
        return
      }
      setOk(tu('ct.created', { vmid, upid: j.upid.slice(0, 60) }))
      // Refresh the SSR table after a short pause (Proxmox needs ~5s to extract the template)
      setTimeout(() => { router.refresh(); onClose() }, 3000)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal onClose={onClose} label={tu('msg.newCt')} backdrop="bg-black/50" className="bg-surface border border-border rounded-xl p-6 max-w-lg w-full space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-text-primary font-semibold flex items-center gap-2 text-lg">
            <Plus size={18} className="text-page-accent" /> {tu('msg.newCt')}
          </h2>
          <button aria-label={tu('close')} type="button" onClick={onClose} className="text-text-muted hover:text-text-primary">
            <X size={16} />
          </button>
        </div>

        <div className="rounded-md bg-page-accent-10 border border-page-accent-30 p-3 flex gap-2 text-xs text-text-muted">
          <Info size={14} className="text-page-accent shrink-0 mt-0.5" />
          <div>
            Creates a new LXC container on Proxmox with the API token <code>cc-power</code> (CMDPower role).
            The VMID must be unique across the cluster. The container starts as an unprivileged user
            (nesting disabled). Once created it appears in <code>/infrastructure</code> and the Proxmox web UI.
          </div>
        </div>

        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="input-label">VMID</span>
              <input type="number" min={100} max={9999} required value={vmid}
                onChange={e => setVmid(parseInt(e.target.value) || 0)}
                className="input-field font-mono" />
              <span className="text-xs text-text-muted mt-1 block">{tu('ct.vmidHint')}</span>
            </label>
            <label className="block">
              <span className="input-label">{tu('msg.hostname')}</span>
              <input type="text" required value={hostname}
                onChange={e => setHostname(e.target.value)}
                placeholder="test-ct"
                className="input-field font-mono" />
              <span className="text-xs text-text-muted mt-1 block">{tu('ct.hostnameHint')}</span>
            </label>
          </div>

          <label className="block">
            <span className="input-label">{tu('msg.ctTemplate', { n: templates.length })}</span>
            <select value={template} onChange={e => setTemplate(e.target.value)} required
              className="input-field">
              {templates.length === 0 && <option value="">{tu('msg.ctNoTemplates')}</option>}
              {templates.map(t => (
                <option key={t.volid} value={t.volid}>
                  {t.volid.replace(/^[^/]+\//, '')} ({(t.size / 1024 / 1024).toFixed(0)} MB)
                </option>
              ))}
            </select>
            <span className="text-xs text-text-muted mt-1 block">
              {tu('ct.templatesHint')}
            </span>
          </label>

          <label className="block">
            <span className="input-label">{tu('msg.ctStorage')}</span>
            <select value={storage} onChange={e => setStorage(e.target.value)} required className="input-field font-mono">
              {storages.length === 0 && <option value="">{tu('msg.ctNoStorages')}</option>}
              {storages.map(st => <option key={st} value={st}>{st}</option>)}
            </select>
          </label>

          <div>
            <div className="input-label mb-1">{tu('ct.resources')}</div>
            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <input type="number" min={1} max={32} required value={cores}
                  onChange={e => setCores(parseInt(e.target.value) || 1)}
                  className="input-field font-mono" />
                <span className="text-xs text-text-muted mt-1 block">{tu('msg.cores')}</span>
              </label>
              <label className="block">
                <input type="number" min={128} max={65536} step={128} required value={memoryMb}
                  onChange={e => setMemoryMb(parseInt(e.target.value) || 128)}
                  className="input-field font-mono" />
                <span className="text-xs text-text-muted mt-1 block">{tu('msg.ramMb')}</span>
              </label>
              <label className="block">
                <input type="number" min={2} max={500} required value={diskGb}
                  onChange={e => setDiskGb(parseInt(e.target.value) || 2)}
                  className="input-field font-mono" />
                <span className="text-xs text-text-muted mt-1 block">{tu('msg.diskGb')}</span>
              </label>
            </div>
          </div>

          <div>
            <div className="input-label mb-1">{tu('ct.network')}</div>
            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <select value={vlan} onChange={e => setVlan(parseInt(e.target.value))}
                  className="input-field font-mono">
                  <option value={0}>{tu('msg.untagged')}</option>
                  {vlans.map(v => <option key={v.id} value={v.id}>VLAN {v.id} · {v.name}</option>)}
                </select>
                <span className="text-xs text-text-muted mt-1 block">{tu('msg.bridgeTag', { v: vlan || '—' })}</span>
              </label>
              <label className="block col-span-2">
                <input type="text" value={ipCidr}
                  onChange={e => setIpCidr(e.target.value)}
                  placeholder={tu('ct.ipPlaceholder')}
                  className="input-field font-mono" />
                <span className="text-xs text-text-muted mt-1 block">
                  <code>dhcp</code> / CIDR
                </span>
              </label>
            </div>
          </div>

          {ipCidr !== 'dhcp' && ipCidr !== '' && (
            <label className="block">
              <span className="input-label">{tu('ct.gateway')}</span>
              <input type="text" value={gateway}
                onChange={e => setGateway(e.target.value)}
                placeholder={(vlans.find(v => v.id === vlan)?.subnet ?? '192.0.2.0/24').replace(/\.\d+\/\d+$/, '.1')}
                className="input-field font-mono" />
              <span className="text-xs text-text-muted mt-1 block">
                gateway
              </span>
            </label>
          )}

          <label className="block">
            <span className="input-label">{tu('ct.rootPassword')}</span>
            <input type="password" required minLength={5} value={password}
              onChange={e => setPassword(e.target.value)}
              className="input-field font-mono" />
            <span className="text-xs text-text-muted mt-1 block">
              At least 5 characters. Stored only in Proxmox (never written to CMD).
            </span>
          </label>

          <label className="flex items-center gap-2 text-body cursor-pointer">
            <input type="checkbox" checked={start} onChange={e => setStart(e.target.checked)} className="accent-accent" />
            <span className="text-text-primary">{tu('ct.startAfter')}</span>
          </label>

          {/* Summary */}
          <div className="rounded-md bg-background/60 border border-hover/10 p-3 space-y-1.5 text-body">
            <div className="flex items-center gap-2 text-text-muted text-xs">
              <Server size={11} /> Summary
            </div>
            <div className="font-mono text-text-primary">
              CT <span className="text-page-accent">{vmid}</span> · {hostname || <span className="text-text-muted italic text-xs">{tu('msg.hostname')}?</span>} · {vlan ? `VLAN ${vlan}` : tu('msg.untagged')}
            </div>
            <div className="font-mono text-text-muted text-xs">
              {cores}c / {memoryMb}MB / {diskGb}GB · {ipCidr === 'dhcp' ? 'dhcp' : ipCidr || '?'}
              {ipCidr !== 'dhcp' && gateway && ` gw ${gateway}`}
            </div>
            {start && <div className="text-body text-page-accent">{tu('ct.autostart')}</div>}
          </div>

          {err && (
            <div className="text-body text-red-400 flex items-start gap-1">
              <AlertTriangle size={11} className="mt-0.5 shrink-0" />
              <span className="break-all">{err}</span>
            </div>
          )}
          {ok && (
            <div className="text-body text-accent break-all">{ok}</div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button type="button" onClick={onClose}
              className="text-xs px-3 py-2 rounded text-text-muted hover:text-text-primary">
              cancel
            </button>
            <button type="submit" disabled={busy || !hostname || !template || !password}
              className="text-body px-4 py-2 rounded border border-page-accent-40 bg-page-accent-15 text-page-accent hover:bg-page-accent-15 disabled:opacity-50 transition-colors flex items-center gap-1.5">
              {busy && <Loader2 size={11} className="animate-spin" />}
              {busy ? 'creating…' : 'Create container'}
            </button>
          </div>
        </form>
      </Modal>
  )
}
