'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'

type Proto = 'tcp' | 'udp' | 'icmp' | 'any'
type Action = 'ACCEPT' | 'DROP' | 'REJECT'

interface Rule {
  id: number
  enabled: boolean
  priority: number
  srcIp: string | null
  dstIp: string | null
  proto: Proto
  dport: string | null
  action: Action
  comment: string | null
  createdBy: string | null
  updatedAt: string
}

interface Status {
  chainPresent: boolean
  ruleCount: number
  backupPresent: boolean
  backupAgeSeconds: number
}

const PROTOS: Proto[] = ['any', 'tcp', 'udp', 'icmp']
const ACTIONS: Action[] = ['ACCEPT', 'DROP', 'REJECT']

export default function CustomRulesTab() {
  const tu = useTranslations('ui')
  const [rules, setRules] = useState<Rule[]>([])
  const [status, setStatus] = useState<Status | null>(null)
  const [loading, setLoading] = useState(true)
  const [applying, setApplying] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  // Create form
  const [nSrc, setNSrc] = useState('')
  const [nDst, setNDst] = useState('')
  const [nProto, setNProto] = useState<Proto>('any')
  const [nDport, setNDport] = useState('')
  const [nAction, setNAction] = useState<Action>('ACCEPT')
  const [nComment, setNComment] = useState('')

  async function refresh() {
    setLoading(true)
    setErr(null)
    try {
      const [rr, sr] = await Promise.all([
        fetch('/api/firewall/rules', { cache: 'no-store' }),
        fetch('/api/firewall/rules/status', { cache: 'no-store' }),
      ])
      if (rr.ok) setRules((await rr.json()).rules ?? [])
      if (sr.ok) setStatus(await sr.json())
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    const body: Record<string, unknown> = {
      proto: nProto,
      action: nAction,
    }
    if (nSrc.trim()) body.srcIp = nSrc.trim()
    if (nDst.trim()) body.dstIp = nDst.trim()
    if (nDport.trim()) body.dport = nDport.trim()
    if (nComment.trim()) body.comment = nComment.trim()
    const r = await fetch('/api/firewall/rules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      setErr(j.error ?? `HTTP ${r.status}`)
      return
    }
    setNSrc(''); setNDst(''); setNDport(''); setNComment('')
    await refresh()
  }

  async function toggle(id: number, enabled: boolean) {
    await fetch(`/api/firewall/rules/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    })
    await refresh()
  }

  async function del(id: number) {
    if (!confirm('Delete rule?')) return
    await fetch(`/api/firewall/rules/${id}`, { method: 'DELETE' })
    await refresh()
  }

  async function apply() {
    if (!confirm(tu('fw.confirmApply'))) return
    setApplying(true)
    setMsg(null); setErr(null)
    try {
      const r = await fetch('/api/firewall/rules/apply', { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) {
        setErr(j.error ?? j.stderr ?? `HTTP ${r.status}`)
        return
      }
      setMsg(`Applied ${j.count} rules. ${j.output ?? ''}`)
      await refresh()
    } finally {
      setApplying(false)
    }
  }

  async function rollback() {
    if (!confirm(tu('fw.confirmRollback'))) return
    setApplying(true)
    setMsg(null); setErr(null)
    try {
      const r = await fetch('/api/firewall/rules/rollback', { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) {
        setErr(j.error ?? j.stderr ?? `HTTP ${r.status}`)
        return
      }
      setMsg(`Rolled back: ${j.output ?? ''}`)
      await refresh()
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Status bar */}
      <div className="bg-surface border border-border rounded p-4 flex flex-wrap items-center gap-4">
        <div>
          <p className="text-text-muted text-xs uppercase tracking-wider">{tu('fw.chain')}</p>
          <p className="text-text-primary text-sm">
            {status?.chainPresent
              ? tu('fw.rulesActive', { n: status.ruleCount })
              : tu('fw.notApplied')}
          </p>
        </div>
        <div>
          <p className="text-text-muted text-xs uppercase tracking-wider">{tu('fw.rollbackBackup')}</p>
          <p className="text-text-primary text-sm">
            {status?.backupPresent
              ? tu('fw.secAgo', { n: status.backupAgeSeconds ?? 0 })
              : tu('fw.none')}
          </p>
        </div>
        <div className="ml-auto flex gap-2">
          <button
            onClick={() => void apply()}
            disabled={applying || rules.filter((r) => r.enabled).length === 0}
            className="bg-accent text-background px-3 py-1.5 rounded text-sm hover:opacity-90 disabled:opacity-50"
          >
            {tu('fw.applyN', { n: rules.filter((r) => r.enabled).length })}
          </button>
          <button
            onClick={() => void rollback()}
            disabled={applying || !status?.backupPresent}
            className="bg-surface border border-border px-3 py-1.5 rounded text-sm hover:border-red-500 hover:text-red-500 disabled:opacity-50"
          >
            {tu('fw.rollback')}
          </button>
        </div>
      </div>

      {msg && (
        <div className="bg-accent/10 border border-accent/30 rounded p-3 text-sm text-accent">
          {msg}
        </div>
      )}
      {err && (
        <div className="bg-red-500/10 border border-red-500/30 rounded p-3 text-sm text-red-500">
          {err}
        </div>
      )}

      {/* Rules table */}
      <div className="bg-surface border border-border rounded overflow-x-auto">
        {loading && <div className="px-4 py-3 text-text-muted text-sm">{tu('loading')}</div>}
        {!loading && rules.length === 0 && (
          <div className="px-4 py-3 text-text-muted text-sm">
            {tu('fw.noRules')}
          </div>
        )}
        {!loading && rules.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-text-muted text-xs uppercase tracking-wider">
              <tr>
                <th className="text-left py-2 px-3">On</th>
                <th className="text-left py-2 px-3">Src</th>
                <th className="text-left py-2 px-3">Dst</th>
                <th className="text-left py-2 px-3">Proto</th>
                <th className="text-left py-2 px-3">Port</th>
                <th className="text-left py-2 px-3">{tu('action')}</th>
                <th className="text-left py-2 px-3">{tu('comment')}</th>
                <th className="py-2 px-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-3">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) => void toggle(r.id, e.target.checked)}
                    />
                  </td>
                  <td className="py-2 px-3 font-mono text-xs">{r.srcIp ?? '*'}</td>
                  <td className="py-2 px-3 font-mono text-xs">{r.dstIp ?? '*'}</td>
                  <td className="py-2 px-3">{r.proto}</td>
                  <td className="py-2 px-3 font-mono text-xs">{r.dport ?? '*'}</td>
                  <td className="py-2 px-3">
                    <span
                      className={
                        r.action === 'ACCEPT'
                          ? 'text-emerald-500'
                          : r.action === 'DROP'
                          ? 'text-red-500'
                          : 'text-amber-500'
                      }
                    >
                      {r.action}
                    </span>
                  </td>
                  <td className="py-2 px-3 text-text-muted text-xs">{r.comment ?? '—'}</td>
                  <td className="py-2 px-3 text-right">
                    <button
                      onClick={() => void del(r.id)}
                      className="text-xs text-red-500 hover:text-red-400"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Create form */}
      <form
        onSubmit={create}
        className="bg-surface border border-border rounded p-4 space-y-3"
      >
        <p className="text-text-primary text-sm">{tu('fw.addRule')}</p>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
          <div>
            <label className="text-text-muted text-xs">Src IP</label>
            <input
              value={nSrc}
              onChange={(e) => setNSrc(e.target.value)}
              placeholder="10.0.10.0/24"
              className="w-full bg-background border border-border rounded px-2 py-1 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <label className="text-text-muted text-xs">Dst IP</label>
            <input
              value={nDst}
              onChange={(e) => setNDst(e.target.value)}
              placeholder="10.0.40.3"
              className="w-full bg-background border border-border rounded px-2 py-1 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <label className="text-text-muted text-xs">Proto</label>
            <select
              value={nProto}
              onChange={(e) => setNProto(e.target.value as Proto)}
              className="w-full bg-background border border-border rounded px-2 py-1 text-xs mt-1"
            >
              {PROTOS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-text-muted text-xs">Dport</label>
            <input
              value={nDport}
              onChange={(e) => setNDport(e.target.value)}
              placeholder="80 or 1000:2000"
              disabled={nProto !== 'tcp' && nProto !== 'udp'}
              className="w-full bg-background border border-border rounded px-2 py-1 text-xs font-mono mt-1 disabled:opacity-40"
            />
          </div>
          <div>
            <label className="text-text-muted text-xs">{tu('action')}</label>
            <select
              value={nAction}
              onChange={(e) => setNAction(e.target.value as Action)}
              className="w-full bg-background border border-border rounded px-2 py-1 text-xs mt-1"
            >
              {ACTIONS.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-text-muted text-xs">{tu('comment')}</label>
            <input
              value={nComment}
              onChange={(e) => setNComment(e.target.value)}
              placeholder={tu('optional')}
              maxLength={200}
              className="w-full bg-background border border-border rounded px-2 py-1 text-xs mt-1"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="bg-accent text-background px-3 py-1.5 rounded text-sm hover:opacity-90"
          >
            Add rule
          </button>
        </div>
        <p className="text-text-muted text-xs">
          Rules are applied into a separate chain <code className="font-mono">cc-rules</code>,
          with a FORWARD jump to it in the first position. Apply creates a backup for rollback.
        </p>
      </form>
    </div>
  )
}
