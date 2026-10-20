'use client'

// Dashboard tile of the zerotier module: members online / authorized, waiting for authorization.
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import Stat from '@/components/dashboard/Stat'
import type { ZtSnapshot } from './collect'

export default function ZerotierTile() {
  const t = useTranslations('moduleTiles.zerotier')
  const d = useAggEntry<ZtSnapshot>('slow.zerotier').data
  if (!d?.configured || d.error) return null
  const online = d.members.filter(m => m.online).length
  const waiting = d.members.filter(m => !m.authorized).length
  return (
    <>
      <Stat label={t('online')} value={`${online}/${d.members.length}`} tone="text-accent" />
      <Stat label={t('waiting')} value={String(waiting)} tone={waiting ? 'text-yellow-400' : 'text-text-primary'} />
    </>
  )
}
