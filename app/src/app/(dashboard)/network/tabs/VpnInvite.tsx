'use client'

// "Invite a device" for the VPN tab: the network ID to give out and the steps for each system. A device that
// joins shows up in the member list as waiting — authorize it there (or add it by address beforehand).
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Copy, Check, UserPlus } from 'lucide-react'

const OS = ['desktop', 'linux', 'mobile'] as const
type Os = typeof OS[number]

export default function VpnInvite({ networkId, waiting }: { networkId: string; waiting: number }) {
  const t = useTranslations('network.vpn.invite')
  const [os, setOs] = useState<Os>('desktop')
  const [copied, setCopied] = useState<string | null>(null)
  const copy = (v: string) => navigator.clipboard.writeText(v).then(() => { setCopied(v); setTimeout(() => setCopied(null), 1500) })
  const commands: Record<Os, string | null> = {
    desktop: null,
    linux: `curl -s https://install.zerotier.com | sudo bash && sudo zerotier-cli join ${networkId}`,
    mobile: null,
  }
  const cmd = commands[os]
  return (
    <div className="glass-card rounded-3xl p-4 sm:p-5">
      <h3 className="text-sm font-medium text-text-primary mb-3 flex items-center gap-2"><UserPlus size={16} className="text-page-accent" /> {t('title')}</h3>
      <button type="button" onClick={() => void copy(networkId)} title={t('copyId')}
        className="w-full flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/40 px-3 py-2 font-mono text-body text-text-primary hover:border-accent/40">
        <span className="truncate">{networkId || '—'}</span>
        {copied === networkId ? <Check size={14} className="text-accent" /> : <Copy size={14} className="text-text-muted" />}
      </button>
      <div role="tablist" className="mt-3 inline-flex rounded-lg border border-border/60 p-0.5 text-xs">
        {OS.map(k => (
          <button key={k} type="button" role="tab" aria-selected={os === k} onClick={() => setOs(k)}
            className={`px-2.5 py-1 rounded-md ${os === k ? 'bg-page-accent-15 text-page-accent' : 'text-text-muted hover:text-text-primary'}`}>{t(`os.${k}`)}</button>
        ))}
      </div>
      <ol className="mt-3 space-y-1.5 text-xs text-text-muted list-decimal pl-4">
        <li>{t(`steps.${os}.install`)}</li>
        <li>{t(`steps.${os}.join`)}</li>
        <li>{t('authorize')}</li>
      </ol>
      {cmd && (
        <button type="button" onClick={() => void copy(cmd)} title={t('copyCmd')}
          className="mt-3 w-full text-left rounded-lg border border-border/60 bg-background/40 px-3 py-2 font-mono text-xs text-text-primary break-all hover:border-accent/40 flex gap-2">
          <span className="flex-1">{cmd}</span>{copied === cmd ? <Check size={14} className="text-accent shrink-0" /> : <Copy size={14} className="text-text-muted shrink-0" />}
        </button>
      )}
      {waiting > 0 && <p className="mt-3 text-xs text-amber-400">{t('waiting', { n: waiting })}</p>}
    </div>
  )
}
