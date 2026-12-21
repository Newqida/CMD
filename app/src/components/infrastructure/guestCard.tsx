// The small parts of a guest's card, shared by this installation's own guests and those of other servers.

export const VLAN_TONE: Record<number, string> = {
  10: 'text-blue-400 border-blue-800/70',
  20: 'text-purple-400 border-purple-800/70',
  30: 'text-orange-400 border-orange-800/70',
  40: 'text-accent border-accent/30',
  99: 'text-red-400 border-red-800/70',
}

export function fmtUptime(sec: number): string {
  if (sec >= 86400) return `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h`
  if (sec >= 3600) return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
  return `${Math.floor(sec / 60)}m`
}

export function Meter({ label, ratio }: { label: string; ratio: number | null }) {
  const pct = ratio === null ? 0 : Math.min(100, Math.max(0, ratio * 100))
  const tone = pct >= 90 ? 'bg-red-400' : pct >= 75 ? 'bg-yellow-400' : 'bg-accent'
  return (
    <div className="flex items-center gap-2">
      <span className="w-7 text-xs text-text-muted">{label}</span>
      <div className="h-1 flex-1 rounded-full bg-background">
        <div className={`h-1 rounded-full ${tone} w-full origin-left transition-transform duration-300 `} style={{ transform: `scaleX(${Math.min(1, (pct) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
      </div>
      <span className="w-9 text-right font-mono text-xs text-text-muted">{ratio === null ? '—' : `${pct.toFixed(0)}%`}</span>
    </div>
  )
}
