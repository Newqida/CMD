// Машины веб-терминала. Источников два: строка TERMINAL_ALLOWED_HOSTS в .env («имя:адрес:порт,…» — задаётся при установке)
// и таблица terminal_hosts (добавляются с сайта). Мост cc-terminal забирает общий список через /api/sync/terminal
// и сам проверяет по нему каждое подключение, поэтому страница терминала на безопасность не влияет.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/prisma'

export interface TermHost { id: number | null; alias: string; host: string; port: number; user: string; note: string | null; source: 'env' | 'db' }

const ALIAS = /^[a-z0-9][a-z0-9_-]{0,31}$/i
const HOSTNAME = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i
const USER = /^[a-z_][a-z0-9_-]{0,31}$/i

export function envHosts(): TermHost[] {
  const user = process.env.TERMINAL_SSH_USER || 'root'
  return (process.env.TERMINAL_ALLOWED_HOSTS ?? '').split(',').map((x) => x.trim()).filter(Boolean).flatMap((x) => {
    const [alias, host, port] = x.split(':')
    return alias && host ? [{ id: null, alias, host, port: port ? Number(port) : 22, user, note: null, source: 'env' as const }] : []
  })
}

/** общий список: записи из .env главнее одноимённых из базы */
export async function listHosts(): Promise<TermHost[]> {
  const env = envHosts()
  const taken = new Set(env.map((h) => h.alias))
  const db = await prisma.terminalHost.findMany({ orderBy: { alias: 'asc' } }).catch(() => [])
  return [...env, ...db.filter((h) => !taken.has(h.alias)).map((h) => ({ id: h.id, alias: h.alias, host: h.host, port: h.port, user: h.user, note: h.note, source: 'db' as const }))]
}

export function parseHost(body: Record<string, unknown>): { data?: { alias: string; host: string; port: number; user: string; note: string | null }; error?: string } {
  const s = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '')
  const alias = s('alias'), host = s('host'), user = s('user') || 'root'
  const port = body.port === undefined || body.port === '' ? 22 : Number(body.port)
  if (!ALIAS.test(alias)) return { error: 'alias: letters, digits, - and _ (up to 32)' }
  if (!HOSTNAME.test(host)) return { error: 'host: address or host name expected' }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'port must be 1…65535' }
  if (!USER.test(user)) return { error: 'user: invalid name' }
  return { data: { alias, host, port, user, note: s('note').slice(0, 200) || null } }
}

/** общий секрет приложения и моста терминала: выводится из NEXTAUTH_SECRET, отдельной переменной не нужно */
export function internalToken(): string {
  return createHmac('sha256', process.env.NEXTAUTH_SECRET ?? '').update('cc-terminal').digest('hex')
}
export function isInternal(req: Request): boolean {
  const got = Buffer.from(req.headers.get('x-cmd-internal') ?? ''), want = Buffer.from(internalToken())
  return !!process.env.NEXTAUTH_SECRET && got.length === want.length && timingSafeEqual(got, want)
}
