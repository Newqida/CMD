// CMD pings the addresses set on device pages itself, from the hub: no blackbox_exporter and no Prometheus of one's own.
// The answers go to the hub's store under the names a blackbox exporter would give them, so alert rules, the figure for
// 24 hours and the charts do not care who asked. Where a Prometheus does the pinging (CMD_PROBES_TOKEN is set and it reads
// /api/sync/probes), CMD leaves it to it.
import { execFile } from 'node:child_process'
import { loadProbes } from '@/lib/probes'
import { query, writeMetrics } from '@/lib/collect/prom'
import type { Probe } from '@/lib/collect/collectors/monitoring'

export const PING_JOB = 'blackbox-icmp-cmd'
const AT_ONCE = 25

export const pingsItself = (): boolean => !process.env.CMD_PROBES_TOKEN

/** The average of the answers in seconds out of what ping prints; null — nobody answered. */
export function answerTime(out: string): number | null {
  const m = /(?:rtt|round-trip)[^=]*=\s*[\d.]+\/([\d.]+)\//.exec(out)
  return m ? Number(m[1]) / 1000 : null
}

/** Three short questions, so that one lost packet is not an outage. */
const ping = (target: string): Promise<number | null> => new Promise((done, fail) => {
  execFile('ping', ['-n', '-q', '-c', '3', '-i', '0.2', '-W', '1', target], { timeout: 4000, env: { ...process.env, LC_ALL: 'C' } }, (err, out) => {
    // nobody asked is not the same as nobody answered
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return fail(new Error('there is no ping on the hub'))
    done(answerTime(String(out)))
  })
})

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')

export function pingMetrics(list: { target: string; device: string; deviceId: number; sec: number | null }[]): string {
  return list.map((p) => {
    const l = `{job="${PING_JOB}",instance="${esc(p.target)}",device="${esc(p.device)}",device_id="${p.deviceId}",check_type="icmp"}`
    return `probe_success${l} ${p.sec === null ? 0 : 1}\n${p.sec === null ? '' : `probe_duration_seconds${l} ${p.sec}\n`}`
  }).join('')
}

export async function pingTick(): Promise<{ probes: Probe[] }> {
  const list = await loadProbes()
  if (!list.length) return { probes: [] }
  const answers: { target: string; device: string; deviceId: number; sec: number | null }[] = []
  for (let i = 0; i < list.length; i += AT_ONCE) {
    answers.push(...await Promise.all(list.slice(i, i + AT_ONCE).map(async (p) => ({ ...p, sec: await ping(p.target) }))))
  }
  // without a store of its own the hub still shows the answer of this minute
  await writeMetrics(pingMetrics(answers)).catch(() => {})
  const byTarget = async (q: string) => new Map((await query(q).catch(() => [])).map((r) => [r.metric.instance, Number(r.value[1])]))
  const [day, since] = await Promise.all([
    byTarget(`avg_over_time(probe_success{job="${PING_JOB}"}[24h])`),
    byTarget(`time() - tfirst_over_time(probe_success{job="${PING_JOB}"}[24h])`),
  ])
  return { probes: answers.map((a) => ({ job: PING_JOB, target: a.target, ok: a.sec !== null, durationSec: a.sec, httpStatus: null, sslDaysLeft: null, avail24h: day.get(a.target) ?? null, sinceSec: since.get(a.target) ?? null })) }
}
