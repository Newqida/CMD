'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'

type InviteInfo = { email: string; role: string; expiresAt: string }

export default function InviteAcceptPage() {
  const { token } = useParams() as { token: string }
  const router = useRouter()
  const [info, setInfo] = useState<InviteInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    void (async () => {
      const r = await fetch(`/api/invite/${token}`)
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        setLoadError(j.error ?? 'Invite invalid')
        return
      }
      setInfo(await r.json())
    })()
  }, [token])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password !== password2) {
      setError('Passwords do not match')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters')
      return
    }
    setSubmitting(true)
    try {
      const r = await fetch(`/api/invite/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password, name }),
      })
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        setError(j.error ?? `HTTP ${r.status}`)
        return
      }
      // Successful — redirect to login
      router.push('/login?welcome=1')
    } finally {
      setSubmitting(false)
    }
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="bg-surface border border-border rounded p-6 max-w-md w-full">
          <h1 className="text-lg text-text-primary mb-2">Invite invalid</h1>
          <p className="text-text-muted text-sm">{loadError}</p>
          <p className="text-text-muted text-xs mt-4">
            The link may have expired (7 days) or has already been used. Ask an admin for a new one.
          </p>
        </div>
      </div>
    )
  }

  if (!info) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <p className="text-text-muted">Loading invite…</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <form
        onSubmit={submit}
        className="bg-surface border border-border rounded p-6 max-w-md w-full space-y-4"
      >
        <div>
          <h1 className="text-lg text-text-primary">Accept invite</h1>
          <p className="text-text-muted text-sm mt-1">
            You are joining as <span className="text-accent">{info.role}</span> with email{' '}
            <span className="text-text-primary">{info.email}</span>.
          </p>
        </div>

        <div>
          <label className="text-text-muted text-xs uppercase tracking-wider">Username</label>
          <input
            type="text"
            required
            pattern="^[a-z][a-z0-9_-]{2,31}$"
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
            className="w-full bg-background border border-border rounded px-3 py-2 text-sm mt-1"
            placeholder="e.g. john_doe"
          />
          <p className="text-text-muted text-xs mt-1">
            3-32 chars, lowercase, digits, _ or -, must start with letter
          </p>
        </div>

        <div>
          <label className="text-text-muted text-xs uppercase tracking-wider">Display name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-background border border-border rounded px-3 py-2 text-sm mt-1"
            placeholder="Optional"
          />
        </div>

        <div>
          <label className="text-text-muted text-xs uppercase tracking-wider">Password</label>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-background border border-border rounded px-3 py-2 text-sm mt-1"
          />
        </div>

        <div>
          <label className="text-text-muted text-xs uppercase tracking-wider">
            Confirm password
          </label>
          <input
            type="password"
            required
            minLength={8}
            value={password2}
            onChange={(e) => setPassword2(e.target.value)}
            className="w-full bg-background border border-border rounded px-3 py-2 text-sm mt-1"
          />
        </div>

        {error && <p className="text-red-500 text-sm">{error}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full bg-accent text-background py-2 rounded text-sm hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </div>
  )
}
