'use client'

// Create / edit a Cloudflare DNS record (Network → Domain), and the record types shared with DomainList.

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ShieldCheck, ShieldOff, Plus, Pencil, AlertTriangle, X } from 'lucide-react'
import Modal from '@/components/Modal'

export interface CfRecord {
  id:       string
  type:     string
  name:     string
  content:  string
  ttl:      number
  proxied:  boolean
  comment?: string | null
}

const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX'] as const

export type RecordType = typeof RECORD_TYPES[number]

export default function RecordModal({ initial, onClose, onSaved }: { initial?: CfRecord; onClose: () => void; onSaved: () => void }) {
  const tu = useTranslations('ui')
  const [type, setType] = useState<RecordType>((initial?.type as RecordType) ?? 'A')
  const [name, setName] = useState(initial?.name ?? '')
  const [content, setContent] = useState(initial?.content ?? '')
  const [ttl, setTtl] = useState<number>(initial?.ttl ?? 1)
  const [proxied, setProxied] = useState(initial?.proxied ?? false)
  const [comment, setComment] = useState(initial?.comment ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const isEdit = !!initial

  const submit = async () => {
    setBusy(true); setErr(null)
    try {
      const url = isEdit ? `/api/cloudflare/dns/${encodeURIComponent(initial.id)}` : '/api/cloudflare/dns'
      const method = isEdit ? 'PATCH' : 'POST'
      const r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, name, content, ttl, proxied: isProxiable(type) ? proxied : false, comment: comment || undefined }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
      onSaved()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal onClose={onClose} label={isEdit ? tu('msg.dnsEdit') : tu('msg.dnsNew')} className="glass-card rounded-2xl p-4 sm:p-5 max-w-lg w-full space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium text-text-primary flex items-center gap-2">
            {isEdit ? <Pencil size={16} className="text-page-accent" /> : <Plus size={16} className="text-page-accent" />}
            {isEdit ? tu('msg.dnsEdit') : tu('msg.dnsNew')}
          </h2>
          <button aria-label={tu('close')} onClick={onClose} className="text-text-muted hover:text-text-primary"><X size={16} /></button>
        </div>

        <div className="grid grid-cols-4 gap-3">
          <label className="block col-span-1">
            <span className="input-label">{tu('dns.type')}</span>
            <select value={type} onChange={e => setType(e.target.value as RecordType)} className="input-field font-mono">
              {RECORD_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="block col-span-3">
            <span className="input-label">{tu('dns.name')}</span>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="subdomain.example.com" className="input-field font-mono" />
          </label>
        </div>

        <label className="block">
          <span className="input-label">{tu('dns.content')}</span>
          <input value={content} onChange={e => setContent(e.target.value)} placeholder={contentPlaceholder(type)} className="input-field font-mono" />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="input-label">TTL</span>
            <select value={ttl} onChange={e => setTtl(parseInt(e.target.value))} className="input-field font-mono">
              <option value={1}>{tu('dns.auto')}</option>
              <option value={60}>1 min</option>
              <option value={300}>5 min</option>
              <option value={3600}>1 hour</option>
              <option value={86400}>1 day</option>
            </select>
          </label>
          {isProxiable(type) && (
            <label className="flex items-center gap-2 self-end pb-2 cursor-pointer">
              <input type="checkbox" checked={proxied} onChange={e => setProxied(e.target.checked)} className="accent-current text-page-accent" />
              <span className="text-body text-text-primary flex items-center gap-1">
                {proxied
                  ? <ShieldCheck size={14} className="text-page-accent" />
                  : <ShieldOff size={14} className="text-text-muted text-xs" />}
                {tu('dns.proxyCf')}
              </span>
            </label>
          )}
        </div>

        <label className="block">
          <span className="input-label">{tu('dns.commentOpt')}</span>
          <input value={comment ?? ''} onChange={e => setComment(e.target.value)} className="input-field" placeholder={tu('dns.commentPh')} />
        </label>

        {err && (
          <div className="text-body text-rose-400 flex items-start gap-1">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span className="break-all">{err}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button onClick={onClose} className="text-body px-3 py-2 rounded-sm text-text-muted hover:text-text-primary">cancel</button>
          <button
            onClick={submit}
            disabled={busy || !name || !content}
            className="text-body px-4 py-2 rounded-lg border bg-page-accent-15 text-page-accent border-page-accent-30 disabled:opacity-50 flex items-center gap-1.5"
          >
            {busy ? '…' : isEdit ? tu('save') : tu('msg.create')}
          </button>
        </div>
      </Modal>
  )
}

function isProxiable(t: string): boolean { return t === 'A' || t === 'AAAA' || t === 'CNAME' }

function contentPlaceholder(t: RecordType): string {
  switch (t) {
    case 'A':     return '203.0.113.10'
    case 'AAAA':  return '2001:db8::1'
    case 'CNAME': return 'target.example.com'
    case 'TXT':   return 'v=spf1 include:_spf.google.com ~all'
    case 'MX':    return '10 mail.example.com'
  }
}
