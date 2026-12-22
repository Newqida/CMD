// The grid of the backup calendar (app/(dashboard)/backups/BackupCalendar.tsx), apart from its drawing. Days are
// YYYY-MM-DD all through: they were counted in the reader's time zone already and must not be moved again.

const DAY_MS = 86_400_000

/** 53 weeks ending with the one `today` is in, Monday first; days still to come are null. */
export function calendarWeeks(today: string): (string | null)[][] {
  const now = Date.parse(`${today}T00:00:00Z`)
  const monday = now - ((new Date(now).getUTCDay() + 6) % 7) * DAY_MS
  return Array.from({ length: 53 }, (_, w) => Array.from({ length: 7 }, (_, d) => {
    const at = monday + ((w - 52) * 7 + d) * DAY_MS
    return at > now ? null : new Date(at).toISOString().slice(0, 10)
  }))
}

/** 0 — nothing, 1…4 — by quarters of the fullest day. */
export const levelOf = (n: number, most: number): number => (n <= 0 || most <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((n / most) * 4))))
