'use client'

import { useState } from 'react'
import { getSession, signIn } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'

export default function LoginPage() {
  const t = useTranslations('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)
  const router = useRouter()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')

    const enter = () => signIn('credentials', { username, password, redirect: false })
    let result = await enter()
    // Every /api/auth answer to a browser without the CSRF cookie sets a new one, so an answer still on its way can
    // replace the one this form was sent with. NextAuth then says 200 without having looked at the password.
    if (result?.ok && !(await getSession())?.user) result = await enter()

    if (result?.ok) {
      router.push('/')
      router.refresh()
    } else {
      const locked = /^locked:(\d+)$/.exec(result?.error ?? '')
      setError(locked ? t('locked', { minutes: Number(locked[1]) }) : t('invalidCredentials'))
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="w-full max-w-sm">
        <div className="bg-surface border border-border rounded-sm p-8">
          <div className="mb-8 text-center">
            <h1 className="text-accent font-bold text-xl tracking-wider">{t('brand')}</h1>
            <p className="text-text-muted text-xs mt-1">{t('domain')}</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="text-text-muted text-xs block mb-1">{t('username')}</label>
              <input
                type="text"
                value={username}
                onChange={e => setUsername(e.target.value)}
                className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body text-text-primary focus:outline-hidden focus:border-accent"
                autoFocus
              />
            </div>

            <div>
              <label className="text-text-muted text-xs block mb-1">{t('password')}</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body text-text-primary focus:outline-hidden focus:border-accent"
              />
            </div>

            {error && (
              <p className="text-red-400 text-body">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-accent/10 border border-accent/30 text-accent rounded-sm px-4 py-2 text-body hover:bg-accent/20 transition-colors disabled:opacity-50"
            >
              {loading ? t('submitting') : t('submit')}
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
