// Единый вид «подпись сверху — значение под ней» для мелких показателей внутри карточек Dashboard.
import type { ReactNode } from 'react'

export default function Stat({ label, value, tone = 'text-text-primary', sub, icon }: {
  label: string; value: ReactNode; tone?: string; sub?: ReactNode; icon?: ReactNode
}) {
  return (
    <div className="bg-background/50 rounded px-2.5 py-2 min-w-0">
      <div className="text-text-muted text-[0.6875rem] uppercase tracking-wide truncate flex items-center gap-1">{icon}{label}</div>
      <div className={`font-mono text-base font-semibold truncate ${tone}`}>{value}</div>
      {sub && <div className="text-text-muted text-[0.6875rem] font-mono truncate">{sub}</div>}
    </div>
  )
}
