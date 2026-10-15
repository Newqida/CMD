'use client'

// PageHeading — the page title. The kanji eyebrow was removed (it was unreadable
// and confused users). The `kanji` prop stays optional so the callers
// do not need to change.

import InfoHint from '@/components/InfoHint'

interface Props {
  english: string
  /** page explanation — an "i" icon next to the title */
  hint?:   string
  kanji?:  string
  meta?:   React.ReactNode
}

export default function PageHeading({ english, meta, hint }: Props) {
  return (
    <div className="flex items-end justify-between mb-4">
      <h1 className="text-text-primary font-semibold text-lg flex items-center gap-2">
        {english}
        {hint && <InfoHint text={hint} />}
      </h1>
      {meta && <div className="text-xs text-text-muted">{meta}</div>}
    </div>
  )
}
