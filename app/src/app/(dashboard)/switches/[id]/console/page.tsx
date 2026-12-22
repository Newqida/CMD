import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { getTranslations } from 'next-intl/server'
import { ArrowLeft } from 'lucide-react'
import { authOptions, hasRole } from '@/lib/auth'
import { accessOf, canControlSite } from '@/lib/access'
import { moduleOn } from '@/lib/inventory'
import { switchSource } from '@/lib/switchPage'
import TerminalPane from '../../../terminal/TerminalPane'

// /switches/<source id>/console — the command line of a switch in the browser, over SSH or telnet (terminal/console.js).
// The login is typed into the terminal and kept nowhere.
export const dynamic = 'force-dynamic'

export default async function ConsolePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/login')
  const src = await switchSource((await params).id)
  if (!src || !moduleOn('terminal') || !session.user.role || !hasRole(session.user.role, 'admin') || !canControlSite(await accessOf(session.user.id), src.siteId)) notFound()
  const t = await getTranslations('switchPage.terminal')
  const name = src.name || src.address
  return (
    <div className="flex h-full flex-col gap-3">
      <Link href={`/switches/${src.id}`} className="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-accent"><ArrowLeft size={13} />{name}</Link>
      <h1 className="text-lg font-medium text-text-primary">{t('title', { name })}</h1>
      <p className="max-w-3xl text-xs text-text-muted">{t('hint')}</p>
      <TerminalPane intro={t('intro')} hosts={(['ssh', 'telnet'] as const).map((p) => ({ key: p, label: `${p === 'ssh' ? 'SSH' : 'Telnet'} · ${src.address}`, path: `console?source=${encodeURIComponent(src.id)}&proto=${p}` }))} />
    </div>
  )
}
