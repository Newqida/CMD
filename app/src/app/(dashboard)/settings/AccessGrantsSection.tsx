'use client'

// Settings → Access → who may see and do what, beyond their role.
//
// A person with no grants here is unrestricted: their role decides, which is how a single-site installation
// works and keeps working. The moment one grant is added, that person sees only what is listed — so the screen
// says that out loud rather than leaving an admin to discover it.

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ShieldCheck, Plus, Trash2, Eye, Settings2 } from 'lucide-react'

export interface GrantUser { id: string; username: string; role: string }
export interface GrantSite { id: number; name: string }
export interface GrantDevice { id: number; name: string; siteId: number | null }
export interface Grant { id: number; userId: string; siteId: number | null; deviceId: number | null; control: boolean }

const INPUT = 'bg-background border border-border rounded-lg px-2 py-1 text-sm text-text-primary'
const BTN = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border text-xs text-text-muted hover:text-accent hover:border-accent/50'

export default function AccessGrantsSection({ users, sites, devices, initialGrants }: {
  users: GrantUser[]
  sites: GrantSite[]
  devices: GrantDevice[]
  initialGrants: Grant[]
}) {
  const t = useTranslations('settings.grants')
  const [grants, setGrants] = useState(initialGrants)
  const [error, setError] = useState<string | null>(null)
  const [userId, setUserId] = useState(users[0]?.id ?? '')
  const [target, setTarget] = useState('')          // "site:1" or "device:42"
  const [control, setControl] = useState(false)

  const reload = async () => {
    const r = await fetch('/api/access', { cache: 'no-store' })
    if (r.ok) setGrants(((await r.json()) as { access: Grant[] }).access)
  }

  const fail = async (r: Response) => setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`)

  const add = async () => {
    setError(null)
    const [kind, raw] = target.split(':')
    if (!userId || !kind) return
    const id = Number(raw)
    const device = kind === 'device' ? devices.find((d) => d.id === id) : null
    const body = kind === 'site'
      ? { userId, siteId: id, control }
      // a device grant remembers its site, so the person can reach the device through it
      : { userId, siteId: device?.siteId ?? null, deviceId: id, control }
    const r = await fetch('/api/access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) { await fail(r); return }
    setTarget(''); setControl(false)
    await reload()
  }

  const remove = async (id: number) => {
    setError(null)
    const r = await fetch(`/api/access?id=${id}`, { method: 'DELETE' })
    if (!r.ok) { await fail(r); return }
    await reload()
  }

  const nameOf = (g: Grant): string => {
    if (g.deviceId !== null) return devices.find((d) => d.id === g.deviceId)?.name ?? `#${g.deviceId}`
    return sites.find((s) => s.id === g.siteId)?.name ?? `#${g.siteId}`
  }

  return (
    <section className="bg-surface border border-border rounded-xl">
      <header className="px-4 py-3 border-b border-border flex items-center gap-2">
        <ShieldCheck size={15} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
      </header>
      <p className="px-4 pt-3 text-xs text-text-muted">{t('hint')}</p>
      {error && <p role="alert" className="px-4 pt-2 text-xs text-bad">{error}</p>}

      <div className="p-4 space-y-4">
        {users.map((u) => {
          const mine = grants.filter((g) => g.userId === u.id)
          return (
            <article key={u.id} className="border border-border/70 rounded-lg p-3 space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-sm text-text-primary font-mono">{u.username}</span>
                <span className="text-xs text-text-muted">{u.role}</span>
                <span className="text-xs ml-auto text-text-muted">{mine.length === 0 ? t('unrestricted') : t('limited', { n: mine.length })}</span>
              </div>
              {mine.map((g) => (
                <div key={g.id} className="flex items-center gap-2 text-xs">
                  {g.deviceId !== null ? <Settings2 size={12} className="text-text-muted" /> : <Eye size={12} className="text-text-muted" />}
                  <span className="text-text-primary">{nameOf(g)}</span>
                  <span className="text-text-muted">{g.deviceId !== null ? t('oneDevice') : t('wholeSite')}</span>
                  <span className={g.control ? 'text-accent' : 'text-text-muted'}>{g.control ? t('mayControl') : t('viewOnly')}</span>
                  <button className={`${BTN} ml-auto`} onClick={() => void remove(g.id)}><Trash2 size={12} /></button>
                </div>
              ))}
            </article>
          )
        })}

        <div className="flex items-center gap-2 flex-wrap border-t border-border pt-3">
          <select value={userId} onChange={(e) => setUserId(e.target.value)} className={INPUT}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
          </select>
          <select value={target} onChange={(e) => setTarget(e.target.value)} className={INPUT}>
            <option value="">{t('pickTarget')}</option>
            <optgroup label={t('sitesGroup')}>
              {sites.map((s) => <option key={`site:${s.id}`} value={`site:${s.id}`}>{s.name}</option>)}
            </optgroup>
            <optgroup label={t('devicesGroup')}>
              {devices.map((d) => <option key={`device:${d.id}`} value={`device:${d.id}`}>{d.name}</option>)}
            </optgroup>
          </select>
          <label className="flex items-center gap-1.5 text-xs text-text-muted">
            <input type="checkbox" checked={control} onChange={(e) => setControl(e.target.checked)} />
            {t('alsoControl')}
          </label>
          <button onClick={() => void add()} className={BTN} disabled={!target || !userId}><Plus size={14} />{t('add')}</button>
        </div>
      </div>
    </section>
  )
}
