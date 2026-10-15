// Brute-force protection: after MAX_FAILS failures from one address within WINDOW_MS
// login from that address is blocked for LOCK_MS. Counters live in process memory — a restart resets them.
// The address comes from the proxy headers: Cloudflare → the X-Forwarded-For chain → X-Real-IP.

import { logger } from '@/lib/logger'

const MAX_FAILS = Number(process.env.LOGIN_MAX_FAILS ?? 5)
const WINDOW_MS = 15 * 60_000
const LOCK_MS = Number(process.env.LOGIN_LOCK_MINUTES ?? 15) * 60_000
const FAIL_DELAY_MS = 1_000

interface Entry { fails: number[]; lockedUntil: number }
const G = globalThis as unknown as { __cmdLoginGuard?: Map<string, Entry> }
const store = (G.__cmdLoginGuard ??= new Map<string, Entry>())

type Headers = Record<string, string | string[] | undefined> | undefined
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim()

export function clientIp(headers: Headers): string {
  if (!headers) return 'unknown'
  return one(headers['cf-connecting-ip'])
    || one(headers['x-forwarded-for'])?.split(',')[0].trim()
    || one(headers['x-real-ip'])
    || 'unknown'
}

/** how many more seconds login from the address is blocked; 0 — open */
export function lockedFor(ip: string): number {
  const e = store.get(ip)
  if (!e) return 0
  const left = e.lockedUntil - Date.now()
  return left > 0 ? Math.ceil(left / 1000) : 0
}

export async function loginFailed(ip: string, username: string): Promise<void> {
  const now = Date.now()
  const e = store.get(ip) ?? { fails: [], lockedUntil: 0 }
  e.fails = e.fails.filter(t => now - t < WINDOW_MS)
  e.fails.push(now)
  const locked = e.fails.length >= MAX_FAILS
  if (locked) { e.lockedUntil = now + LOCK_MS; e.fails = [] }
  store.set(ip, e)
  // drop old entries so the table does not grow because of scanners
  if (store.size > 5000) for (const [k, v] of Array.from(store.entries())) if (v.lockedUntil < now && !v.fails.some(t => now - t < WINDOW_MS)) store.delete(k)
  logger.warn({ audit: 'login', ip, username: username.slice(0, 64), locked }, locked ? 'login locked after repeated failures' : 'login failed')
  await new Promise(r => setTimeout(r, FAIL_DELAY_MS))
}

export function loginSucceeded(ip: string): void {
  store.delete(ip)
}
