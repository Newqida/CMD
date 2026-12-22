'use client'

// PageHeading — the page title. The kanji eyebrow was removed (it was unreadable
// and confused users). The `kanji` prop stays optional so the callers
// do not need to change.


interface Props {
  english: string
  kanji?:  string
  /** inside a space-y parent: let the parent set the gap (Tailwind 4 space-y no longer wins over mb-*) */
  flush?:  boolean
  meta?:   React.ReactNode
}

export default function PageHeading({ english, meta, flush }: Props) {
  return (
    <div className={`flex items-end justify-between ${flush ? '' : 'mb-4'}`}>
      <h1 className="text-text-primary font-semibold text-lg flex items-center gap-2">
        {english}
        
      </h1>
      {meta && <div className="text-xs text-text-muted">{meta}</div>}
    </div>
  )
}
