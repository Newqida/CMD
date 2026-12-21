'use client'

import { useTranslations } from 'next-intl'

/** The lamp before a name: green — it reports, red — it has gone silent. The words are in the tooltip. */
export default function StatusDot({ on, small }: { on: boolean; small?: boolean }) {
  const t = useTranslations('infrastructure.places')
  const label = t(on ? 'reportingNow' : 'quiet')
  return <span role="img" aria-label={label} title={label} className={`inline-block shrink-0 rounded-full ${small ? 'h-1.5 w-1.5' : 'h-2 w-2'} ${on ? 'bg-emerald-400' : 'bg-red-500'}`} />
}
