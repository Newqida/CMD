'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'

type InviteInfo = { email: string; role: string; expiresAt: string }

export default function InviteAcceptPage() {
  const t = useTranslations('invite')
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
        setLoadError(j.error ?? t('invalid'))
        return
      }
      setInfo(await r.json())
    })()
  }, [token, t])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password !== password2) {
      setError(t('mismatch'))
      return
    }
    if (password.length < 8) {
      setError(t('short'))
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
        <div className="bg-surface border border-border rounded-sm p-6 max-w-md w-full">
          <h1 className="text-lg text-text-primary mb-2">{t('invalid')}</h1>
          <p className="text-text-muted text-xs">{loadError}</p>
          <p className="text-text-muted text-xs mt-4">{t('expired')}</p>
        </div>
      </div>
    )
  }

  if (!info) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <p className="text-text-muted text-xs">{t('loading')}</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <form
        onSubmit={submit}
        className="bg-surface border border-border rounded-sm p-6 max-w-md w-full space-y-4"
      >
        <div>
          <h1 className="text-lg text-text-primary">{t('title')}</h1>
          <p className="text-text-muted text-xs mt-1">{t('joining', { role: info.role, email: info.email })}</p>
        </div>

        <div>
          <label className="text-text-muted text-xs">{t('username')}</label>
          <input
            type="text"
            required
            pattern="^[a-z][a-z0-9_-]{2,31}$"
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
            className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body mt-1"
            placeholder={t('usernamePh')}
          />
          <p className="text-text-muted text-xs mt-1">{t('usernameHint')}</p>
        </div>

        <div>
          <label className="text-text-muted text-xs">{t('displayName')}</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body mt-1"
            placeholder={t('optional')}
          />
        </div>

        <div>
          <label className="text-text-muted text-xs">{t('password')}</label>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body mt-1"
          />
        </div>

        <div>
          <label className="text-text-muted text-xs">{t('confirm')}</label>
          <input
            type="password"
            required
            minLength={8}
            value={password2}
            onChange={(e) => setPassword2(e.target.value)}
            className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body mt-1"
          />
        </div>

        {error && <p className="text-red-500 text-body">{error}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full bg-accent text-background py-2 rounded-sm text-body hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? t('creating') : t('create')}
        </button>
      </form>
    </div>
  )
}
