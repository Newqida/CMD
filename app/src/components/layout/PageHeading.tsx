'use client'

// PageHeading — заголовок страницы. Kanji eyebrow был убран 2026-07-09 (не читалось,
// путал пользователя). `kanji` prop оставлен опциональным чтобы не менять
// подпись у всех вызывающих страниц.

import InfoHint from '@/components/InfoHint'

interface Props {
  english: string
  /** пояснение к странице — значком «i» рядом с заголовком */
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
