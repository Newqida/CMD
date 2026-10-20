// Brute-force protection: after MAX_FAILS failures from one address within WINDOW_MS
// login from that address is blocked for LOCK_MS. A login name is locked too, after USER_MAX_FAILS
// failures from any addresses — so rotating addresses does not give unlimited tries.
// The name lock does not apply to an address the user recently logged in from, so a stranger
// cannot lock the owner out by failing on purpose with the owner's name.
// Counters live in process memory — a restart resets them.
// The address is X-Real-IP, which cc-nginx sets itself ($remote_addr after its real_ip rules).
// Client-supplied CF-Connecting-IP / X-Forwarded-For are not trusted: anyone can send them.

import { logger } from '@/lib/logger'

const MAX_FAILS = Number(process.env.LOGIN_MAX_FAILS ?? 5)
const WINDOW_MS = 15 * 60_000
const LOCK_MS = Number(process.env.LOGIN_LOCK_MINUTES ?? 15) * 60_000
const FAIL_DELAY_MS = 1_000
const USER_MAX_FAILS = MAX_FAILS * 3

const TRUSTED_MS = 30 * 24 * 3600_000
const TRUSTED_MAX = 2000

interface Entry { fails: number[]; lockedUntil: number }
const G = globalThis as unknown as { __cmdLoginGuard?: Map<string, Entry> }
const store = (G.__cmdLoginGuard ??= new Map<string, Entry>())
const T = globalThis as unknown as { __cmdLoginTrusted?: Map<string, number> }
const trusted = (T.__cmdLoginTrusted ??= new Map<string, number>())

type Headers = Record<string, string | string[] | undefined> | undefined
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim()

export function clientIp(headers: Headers): string {
  return one(headers?.['x-real-ip']) || 'unknown'
}

const ipKey = (ip: string) => `ip:${ip}`
const userKey = (username: string) => `user:${username.toLowerCase().slice(0, 64)}`
const trustKey = (ip: string, username: string) => `${userKey(username)}@${ip}`

function isTrusted(ip: string, username: string): boolean {
  const at = trusted.get(trustKey(ip, username))
  return at !== undefined && Date.now() - at < TRUSTED_MS
}

function leftSec(key: string): number {
  const e = store.get(key)
  if (!e) return 0
  const left = e.lockedUntil - Date.now()
  return left > 0 ? Math.ceil(left / 1000) : 0
}

/** how many more seconds login from the address or for the name is blocked; 0 — open */
export function lockedFor(ip: string, username: string): number {
  const byName = isTrusted(ip, username) ? 0 : leftSec(userKey(username))
  return Math.max(leftSec(ipKey(ip)), byName)
}

function addFail(key: string, max: number, now: number): boolean {
  const e = store.get(key) ?? { fails: [], lockedUntil: 0 }
  e.fails = e.fails.filter(t => now - t < WINDOW_MS)
  e.fails.push(now)
  const locked = e.fails.length >= max
  if (locked) { e.lockedUntil = now + LOCK_MS; e.fails = [] }
  store.set(key, e)
  return locked
}

export async function loginFailed(ip: string, username: string): Promise<void> {
  const now = Date.now()
  const ipLocked = addFail(ipKey(ip), MAX_FAILS, now)
  const userLocked = addFail(userKey(username), USER_MAX_FAILS, now)
  const locked = ipLocked || userLocked
  // drop old entries so the table does not grow because of scanners
  if (store.size > 5000) for (const [k, v] of Array.from(store.entries())) if (v.lockedUntil < now && !v.fails.some(t => now - t < WINDOW_MS)) store.delete(k)
  logger.warn({ audit: 'login', ip, username: username.slice(0, 64), locked, by: userLocked ? 'username' : ipLocked ? 'ip' : undefined }, locked ? 'login locked after repeated failures' : 'login failed')
  await new Promise(r => setTimeout(r, FAIL_DELAY_MS))
}

export function loginSucceeded(ip: string, username: string): void {
  store.delete(ipKey(ip))
  store.delete(userKey(username))
  if (ip === 'unknown') return
  if (trusted.size >= TRUSTED_MAX) trusted.delete(trusted.keys().next().value as string)
  trusted.delete(trustKey(ip, username))
  trusted.set(trustKey(ip, username), Date.now())
}
