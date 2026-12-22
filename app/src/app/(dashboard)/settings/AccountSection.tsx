'use client'

// Own account: name and e-mail, interface language, password change (needs the current password).
// Saves through PATCH /api/users/<own id>; a new password applies to open sessions at once.
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { KeyRound, UserRound } from 'lucide-react'
import { useMounted } from '@/lib/useMounted'
import FieldLabel from '@/components/FieldLabel'
import LocaleSwitcher from '@/components/LocaleSwitcher'

export interface Me { id: string; username: string; name: string | null; email: string | null; role: string; createdAt: string; lastLoginAt: string | null }

const MIN_PASSWORD = 8

export default function AccountSection({ me }: { me: Me }) {
  const t = useTranslations('account')
  const tc = useTranslations('common')
  const router = useRouter()
  const mounted = useMounted()
  const [profile, setProfile] = useState({ name: me.name ?? '', email: me.email ?? '' })
  const [pw, setPw] = useState({ current: '', next: '', repeat: '' })
  const [msg, setMsg] = useState<{ ok: boolean; text: string; where: 'profile' | 'password' } | null>(null)
  const [busy, setBusy] = useState(false)

  const patch = async (body: Record<string, unknown>, where: 'profile' | 'password') => {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(`/api/users/${me.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (!r.ok) { setMsg({ ok: false, where, text: (await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}` }); return false }
      setMsg({ ok: true, where, text: tc('saved') }); router.refresh(); return true
    } catch (e) { setMsg({ ok: false, where, text: e instanceof Error ? e.message : String(e) }); return false } finally { setBusy(false) }
  }
  const saveProfile = (e: React.FormEvent) => { e.preventDefault(); void patch({ name: profile.name, email: profile.email }, 'profile') }
  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pw.next.length < MIN_PASSWORD) { setMsg({ ok: false, where: 'password', text: t('pwShort', { n: MIN_PASSWORD }) }); return }
    if (pw.next !== pw.repeat) { setMsg({ ok: false, where: 'password', text: t('pwMismatch') }); return }
    if (await patch({ currentPassword: pw.current, newPassword: pw.next }, 'password')) setPw({ current: '', next: '', repeat: '' })
  }
  const note = (where: 'profile' | 'password') => msg?.where === where && (
    <span role="status" className={`text-xs ${msg.ok ? 'text-accent' : 'text-red-400'}`}>{msg.text}</span>
  )
  // the server does not know this browser's clock and language: a plain date until the page wakes up
  const date = (s: string | null) => (!s ? '—' : mounted ? new Date(s).toLocaleString() : s.slice(0, 10))

  return (
    <div className="space-y-4">
      <section className="settings-card bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-3 mb-4">
          <span className="w-11 h-11 rounded-full bg-accent/15 text-accent border border-accent/30 flex items-center justify-center"><UserRound size={16} /></span>
          <div className="min-w-0">
            <h2 className="text-text-primary text-sm font-medium truncate">{me.name || me.username}</h2>
            <p className="text-xs text-text-muted">@{me.username} · {t(`role.${me.role}` as 'role.admin')} · {t('lastLogin', { v: date(me.lastLoginAt) })}</p>
          </div>
        </div>
        <form onSubmit={saveProfile} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block"><FieldLabel label={t('name')} hint={t('h.name')} />
            <input className="input-field" value={profile.name} maxLength={64} required placeholder={t('ph.name')} onChange={e => setProfile({ ...profile, name: e.target.value })} /></label>
          <label className="block"><FieldLabel label={t('email')} hint={t('h.email')} />
            <input className="input-field" type="email" value={profile.email} placeholder="name@example.com" onChange={e => setProfile({ ...profile, email: e.target.value })} /></label>
          <div className="sm:col-span-2 flex items-center gap-3">
            <button type="submit" disabled={busy} className="rounded-sm border border-accent/30 bg-accent/10 px-3 py-1.5 text-body text-accent hover:bg-accent/20 disabled:opacity-50">{tc('save')}</button>
            {note('profile')}
          </div>
        </form>
      </section>

      <section className="settings-card bg-surface border border-border rounded-xl p-4 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-text-primary text-sm font-medium">{t('language')}</h2>
          <p className="text-xs text-text-muted">{t('h.language')}</p>
        </div>
        <LocaleSwitcher />
      </section>

      <section className="settings-card bg-surface border border-border rounded-xl p-4">
        <h2 className="text-text-primary text-sm font-medium mb-3 flex items-center gap-2"><KeyRound size={16} className="ic-security" />{t('password')}</h2>
        <form onSubmit={savePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block"><FieldLabel label={t('pwCurrent')} required />
            <input className="input-field" type="password" autoComplete="current-password" required value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} /></label>
          <label className="block"><FieldLabel label={t('pwNew')} hint={t('pwShort', { n: MIN_PASSWORD })} required />
            <input className="input-field" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} /></label>
          <label className="block"><FieldLabel label={t('pwRepeat')} required />
            <input className="input-field" type="password" autoComplete="new-password" required value={pw.repeat} onChange={e => setPw({ ...pw, repeat: e.target.value })} /></label>
          <div className="sm:col-span-3 flex items-center gap-3">
            <button type="submit" disabled={busy} className="rounded-sm border border-accent/30 bg-accent/10 px-3 py-1.5 text-body text-accent hover:bg-accent/20 disabled:opacity-50">{t('pwChange')}</button>
            {note('password')}
          </div>
        </form>
      </section>
    </div>
  )
}
