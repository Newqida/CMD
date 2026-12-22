// When a backup plan is due. The time is the wall clock of whoever wrote the plan, not of the container (UTC) and not
// of the server being copied: "at 02:30" stays 02:30 on both sides of a change to summer time.

export const validZone = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false }
}

const formats = new Map<string, Intl.DateTimeFormat>()
function parts(at: number, tz: string): { y: number; m: number; d: number; h: number; min: number } {
  let f = formats.get(tz)
  if (!f) formats.set(tz, f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }))
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, Number(x.value)]))
  return { y: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute }
}

/** YYYY-MM-DD of a moment in a time zone. */
export function dayIn(at: number, tz: string): string {
  const p = parts(at, tz)
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** The moment a wall clock shows this. A time the change to summer time skips is taken an hour later. */
export function moment(y: number, m: number, d: number, h: number, min: number, tz: string): number {
  const wall = Date.UTC(y, m - 1, d, h, min)
  let at = wall
  for (let i = 0; i < 2; i++) {
    const p = parts(at, tz)
    at += wall - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min)
  }
  return at
}

export interface Schedule { days: number[]; at: string; tz: string }

/** The last time on the schedule that is not after `now`, and the first one after it. */
export function slots(s: Schedule, now: number): { last: number; next: number } {
  const [h, min] = s.at.split(':').map(Number), today = parts(now, s.tz)
  let last = 0, next = 0
  for (let i = -8; i <= 8; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i))
    if (!s.days.includes(((day.getUTCDay() + 6) % 7) + 1)) continue
    const at = moment(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, min, s.tz)
    if (at <= now) last = at
    else if (!next) next = at
  }
  return { last, next }
}
