// One look for "label on top — value below" for small values inside Dashboard cards.
import type { ReactNode } from 'react'

export default function Stat({ label, value, tone = 'text-text-primary', sub, icon }: {
  label: string; value: ReactNode; tone?: string; sub?: ReactNode; icon?: ReactNode
}) {
  return (
    <div className="rounded-lg border border-border/60 bg-background/30 px-3 py-2 min-w-0">
      <div className="text-text-muted text-xs truncate flex items-center gap-1">{icon}{label}</div>
      <div className={`font-mono text-base font-semibold truncate ${tone}`}>{value}</div>
      {sub && <div className="text-text-muted text-xs font-mono truncate">{sub}</div>}
    </div>
  )
}
