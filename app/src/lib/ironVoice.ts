// One figure, one voice.
//
// The temperatures, fans and watts of a server can be told twice: by its management controller over the network (iDRAC,
// iLO, …, a source) and by the system on it (ipmi_exporter, or the agent asking the same controller from inside). They
// are the same sensors, so only one of the two is shown: the controller's own answer when it gives one — it speaks also
// while the system is down — and the system's otherwise. Every reader of `ipmi_*` figures passes them through here.

import type { PromInstantResult } from '@/lib/collect/prom'

export type Voice = 'controller' | 'system'
export const voiceOf = (r: PromInstantResult | undefined): Voice | null => (r ? (r.metric.cmd_source && r.metric.cmd_via !== 'local' ? 'controller' : 'system') : null)

const rank = (r: PromInstantResult) => (voiceOf(r) === 'controller' ? 0 : r.metric.cmd_source ? 2 : 1)

/** Of the rows of one figure, for each server those of one teller. */
export function oneVoice(rows: PromInstantResult[]): PromInstantResult[] {
  const best = new Map<string, { rank: number; source: string }>()
  for (const r of rows) {
    const host = r.metric.cmd_host ?? '', mine = { rank: rank(r), source: r.metric.cmd_source ?? '' }, has = best.get(host)
    if (!has || mine.rank < has.rank || (mine.rank === has.rank && mine.source < has.source)) best.set(host, mine)
  }
  return rows.filter((r) => { const b = best.get(r.metric.cmd_host ?? ''); return b?.source === (r.metric.cmd_source ?? '') && b.rank === rank(r) })
}

/** Redfish says "System Board Fan1A" and "CPU1 Temp" where the controller itself, asked over IPMI, says "Fan1A": the
 *  same sensor keeps one name whichever way it is read. */
export function sensorName(name: string): string {
  return name.replace(/^system board\s+/i, '').replace(/\s+/g, ' ').trim() || name
}
