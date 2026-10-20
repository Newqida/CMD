'use client'

import InfoHint from '@/components/InfoHint'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

interface Status {
  tokenConfigured: boolean
  chatIdConfigured: boolean
  discordConfigured: boolean
  alertmanagerUrl: string
}

type Channel = 'telegram' | 'discord'

export default function NotificationsSection() {
  const tu = useTranslations('ui')
  const t = useTranslations('settings.notifications')
  const tCommon = useTranslations('common')
  const [status, setStatus] = useState<Status | null>(null)
  const [testing, setTesting] = useState<Channel | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      const r = await fetch('/api/notifications/status', { cache: 'no-store' })
      if (r.ok) setStatus(await r.json())
    })()
  }, [])

  async function test(channel: Channel) {
    setTesting(channel)
    setMsg(null); setErr(null)
    try {
      const endpoint = channel === 'telegram' ? '/api/notifications/test' : '/api/notifications/test-discord'
      const r = await fetch(endpoint, { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) {
        setErr(`[${channel}] ${j.error ?? j.hint ?? `HTTP ${r.status}`}`)
        return
      }
      const suffix = channel === 'telegram' && j.message_id ? ` (id ${j.message_id})` : ''
      setMsg(`[${channel}] ${t('testSent')}${suffix}.`)
    } finally {
      setTesting(null)
    }
  }

  const tgReady = !!status?.tokenConfigured && !!status?.chatIdConfigured
  const dcReady = !!status?.discordConfigured
  const anyReady = tgReady || dcReady

  return (
    <div className="bg-surface border border-border rounded-sm divide-y divide-border">
      <div className="px-4 py-3">
        <p className="text-text-primary text-body flex items-center gap-2">{t('title')} <InfoHint text={t('hint')} /></p>
      </div>

      <div className="px-4 py-3 flex items-center justify-between gap-4">
        <div>
          <p className="text-text-primary text-body">{tu('status')}</p>
          <p className="text-text-muted text-xs mt-1">
            {status === null
              ? tCommon('loading')
              : anyReady
              ? t('configured')
              : t('notConfigured')}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex gap-1 flex-wrap justify-end">
            <Badge ok={!!status?.tokenConfigured} label={t('botToken')} />
            <Badge ok={!!status?.chatIdConfigured} label={t('chatId')} />
            <Badge ok={!!status?.discordConfigured} label={t('discordWebhook')} />
          </div>
        </div>
      </div>

      <div className="px-4 py-3 flex items-center justify-between gap-4">
        <div>
          <p className="text-text-primary text-body">Telegram</p>
          <p className="text-text-muted text-xs mt-1">{t('sendTest')}</p>
        </div>
        <button
          disabled={!tgReady || testing !== null}
          onClick={() => void test('telegram')}
          className="bg-accent text-background px-3 py-1.5 rounded-sm text-body hover:opacity-90 disabled:opacity-50 shrink-0"
        >
          {testing === 'telegram' ? tCommon('sending') : t('sendTest')}
        </button>
      </div>

      <div className="px-4 py-3 flex items-center justify-between gap-4">
        <div>
          <p className="text-text-primary text-body">Discord</p>
          <p className="text-text-muted text-xs mt-1">{t('sendTest')}</p>
        </div>
        <button
          disabled={!dcReady || testing !== null}
          onClick={() => void test('discord')}
          className="bg-accent text-background px-3 py-1.5 rounded-sm text-body hover:opacity-90 disabled:opacity-50 shrink-0"
        >
          {testing === 'discord' ? tCommon('sending') : t('sendTest')}
        </button>
      </div>

      {msg && (
        <div className="px-4 py-3 bg-accent/10 text-accent text-body">{msg}</div>
      )}
      {err && (
        <div className="px-4 py-3 bg-red-500/10 text-red-500 text-body">
          {t('testFailed')}: {err}
        </div>
      )}

      <div className="px-4 py-3">
        <details className="group">
          <summary className="text-text-primary text-body cursor-pointer list-none flex items-center justify-between gap-2 hover:text-accent transition-colors">
            <span>{t('faqTitle')}</span>
            <span className="text-text-muted text-xs group-open:rotate-180 transition-transform">
              ▾
            </span>
          </summary>
          <ol className="text-text-muted text-xs mt-3 space-y-3 pl-4 list-decimal">
            <FaqStep title={t('faq.step1Title')} body={t('faq.step1Body')} />
            <FaqStep title={t('faq.step2Title')} body={t('faq.step2Body')} />
            <FaqStep title={t('faq.step3Title')} body={t('faq.step3Body')} />
            <FaqStep title={t('faq.step4Title')} body={t('faq.step4Body')} />
            <FaqStep title={t('faq.step5Title')} body={t('faq.step5Body')} />
          </ol>
        </details>
      </div>
    </div>
  )
}

function FaqStep({ title, body }: { title: string; body: string }) {
  return (
    <li>
      <p className="text-text-primary text-body mb-0.5">{title}</p>
      <p className="text-text-muted text-xs leading-relaxed">{body}</p>
    </li>
  )
}

function Badge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={
        ok
          ? 'text-body border border-emerald-500/40 text-emerald-500 px-2 py-0.5 rounded-sm'
          : 'text-body border border-red-500/40 text-red-500 px-2 py-0.5 rounded-sm'
      }
    >
      {label} {ok ? '✓' : '✗'}
    </span>
  )
}
