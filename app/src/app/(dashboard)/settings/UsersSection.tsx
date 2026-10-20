'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'

type Role = 'viewer' | 'editor' | 'admin'
type Locale = 'en' | 'ru' | 'pl'

type User = {
  id: string
  username: string
  email: string | null
  name: string | null
  role: Role
  locale: Locale
  createdAt: string
  lastLoginAt: string | null
}

type Invite = {
  id: string
  token: string
  email: string
  role: Role
  expiresAt: string
  createdAt: string
}

const ROLES: Role[] = ['viewer', 'editor', 'admin']

export default function UsersSection() {
  const tu = useTranslations('ui')
  const [users, setUsers] = useState<User[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<Role>('viewer')
  const [inviteLink, setInviteLink] = useState<string | null>(null)

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      const [ur, ir] = await Promise.all([
        fetch('/api/users', { cache: 'no-store' }),
        fetch('/api/invites', { cache: 'no-store' }),
      ])
      if (!ur.ok) throw new Error(`users ${ur.status}`)
      if (!ir.ok) throw new Error(`invites ${ir.status}`)
      const uj = await ur.json()
      const ij = await ir.json()
      setUsers(uj.users ?? [])
      setInvites(ij.invites ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    queueMicrotask(() => { void refresh() })
  }, [])

  async function changeRole(id: string, role: Role) {
    const r = await fetch(`/api/users/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role }),
    })
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      alert(tu('errorX', { e: String(j.error ?? r.status) }))
      return
    }
    await refresh()
  }

  async function deleteUser(id: string, username: string) {
    if (!confirm(tu('set.uDelConfirm', { u: username }))) return
    const r = await fetch(`/api/users/${id}`, { method: 'DELETE' })
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      alert(tu('errorX', { e: String(j.error ?? r.status) }))
      return
    }
    await refresh()
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault()
    setInviteLink(null)
    const r = await fetch('/api/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    })
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      alert(tu('errorX', { e: String(j.error ?? r.status) }))
      return
    }
    const j = await r.json()
    const url = `${window.location.origin}/invite/${j.invite.token}`
    setInviteLink(url)
    setInviteEmail('')
    await refresh()
  }

  async function revokeInvite(id: string) {
    if (!confirm(tu('set.uRevokeConfirm'))) return
    const r = await fetch(`/api/invites/${id}`, { method: 'DELETE' })
    if (!r.ok) {
      alert(tu('set.uRevokeErr'))
      return
    }
    await refresh()
  }

  return (
    <div className="bg-surface border border-border rounded-sm divide-y divide-border">
      <div className="px-4 py-3 flex items-center justify-between">
        <span className="text-text-muted text-xs">{tu('set.uTitle')}</span>
        <button
          onClick={() => void refresh()}
          className="text-xs text-text-muted hover:text-text-primary"
        >
          {tu('refresh')}
        </button>
      </div>

      {loading && (
        <div className="px-4 py-3 text-text-muted text-xs">{tu('loading')}</div>
      )}
      {error && (
        <div className="px-4 py-3 text-red-500 text-body">{tu('errorX', { e: error })}</div>
      )}

      {!loading && !error && (
        <>
          {/* Users table */}
          <div className="px-4 py-3 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-text-muted text-xs">
                  <th className="text-left py-2">{tu('set.uUsername')}</th>
                  <th className="text-left py-2">{tu('set.uNameEmail')}</th>
                  <th className="text-left py-2">{tu('role')}</th>
                  <th className="text-left py-2">{tu('set.uLastLogin')}</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2 text-text-primary font-mono">{u.username}</td>
                    <td className="py-2 text-text-muted text-xs">
                      {u.name && <div>{u.name}</div>}
                      {u.email && <div>{u.email}</div>}
                    </td>
                    <td className="py-2">
                      <select
                        value={u.role}
                        onChange={(e) => void changeRole(u.id, e.target.value as Role)}
                        className="bg-background border border-border rounded-sm px-2 py-1 text-body"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 text-text-muted text-xs">
                      {u.lastLoginAt
                        ? new Date(u.lastLoginAt).toLocaleString()
                        : tu('msg.never')}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        onClick={() => void deleteUser(u.id, u.username)}
                        className="text-body text-red-500 hover:text-red-400"
                      >
                        {tu('delete')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Invite form */}
          <div className="px-4 py-3">
            <p className="text-text-primary text-body mb-2">{tu('set.uInvite')}</p>
            <form onSubmit={createInvite} className="flex gap-2 items-end flex-wrap">
              <div className="flex-1 min-w-[200px]">
                <label className="text-text-muted text-xs">{tu('msg.email')}</label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full bg-background border border-border rounded-sm px-2 py-1 text-body mt-1"
                  placeholder="user@example.com"
                />
              </div>
              <div>
                <label className="text-text-muted text-xs">{tu('role')}</label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as Role)}
                  className="bg-background border border-border rounded-sm px-2 py-1 text-body mt-1"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="bg-accent text-background px-3 py-1 rounded-sm text-body hover:opacity-90"
              >
                {tu('set.uCreateInvite')}
              </button>
            </form>
            {inviteLink && (
              <div className="mt-2 p-2 bg-background border border-border rounded-sm">
                <p className="text-text-muted text-xs mb-1">{tu('set.uInviteLink')}</p>
                <div className="flex gap-2 items-center">
                  <code className="text-body text-accent break-all flex-1">{inviteLink}</code>
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(inviteLink)
                    }}
                    className="text-xs text-text-muted hover:text-text-primary shrink-0"
                  >
                    {tu('copy')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Active invites */}
          {invites.length > 0 && (
            <div className="px-4 py-3 overflow-x-auto">
              <p className="text-text-primary text-body mb-2">{tu('set.uActive')}</p>
              <table className="w-full text-xs">
                <thead className="text-text-muted text-xs">
                  <tr>
                    <th className="text-left py-1">{tu('msg.email')}</th>
                    <th className="text-left py-1">{tu('role')}</th>
                    <th className="text-left py-1">{tu('set.uExpires')}</th>
                    <th className="py-1"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {invites.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-1 text-text-primary">{inv.email}</td>
                      <td className="py-1 text-text-muted text-xs">{inv.role}</td>
                      <td className="py-1 text-text-muted text-xs">
                        {new Date(inv.expiresAt).toLocaleDateString()}
                      </td>
                      <td className="py-1 text-right">
                        <button
                          onClick={() => void revokeInvite(inv.id)}
                          className="text-body text-red-500 hover:text-red-400"
                        >
                          {tu('set.uRevoke')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
