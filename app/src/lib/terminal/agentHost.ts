// A server offers itself to the web terminal (agent/setup-terminal.sh → POST /api/agent/terminal).
//
// The agent says where its SSH server answers, as which user, and which host keys it has; the hub answers with
// the terminal's public key, which the script puts into that user's authorized_keys. The agent is trusted with
// its own entry and nothing else, so three things are held here rather than taken from the request:
//   - the entry is keyed by the agent: registering again updates it, it never adds a second one or takes over
//     an entry an admin made by hand;
//   - an address and port another machine already has in the terminal are refused — otherwise a server could
//     put itself in front of a machine people already connect to;
//   - host keys are only written for an address the shared known_hosts does not know yet. A key already on
//     file is never replaced from here: a server that was reinstalled is an admin's call (the line in
//     data/ssh/known_hosts), not something a token can decide.

import { appendFileSync, readFileSync } from 'node:fs'
import { prisma } from '@/lib/prisma'

const KNOWN_HOSTS = process.env.SSH_KNOWN_HOSTS ?? '/ssh/known_hosts'
const HOSTNAME = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i
const USER = /^[a-z_][a-z0-9_-]{0,31}$/i
// the types the terminal bridge can check (terminal/server.js, HOST_KEY_ALGOS)
const KEY_TYPES = new Set(['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa'])
const BLOB = /^[A-Za-z0-9+/]{20,8192}={0,2}$/

export interface TerminalOffer { host: string; port: number; user: string; hostKeys: { type: string; blob: string }[] }

/** what the agent sent, checked; the address falls back to the one the call came from */
export function parseOffer(body: unknown, callerIp?: string): { offer?: TerminalOffer; error?: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const host = typeof b.host === 'string' && b.host.trim() ? b.host.trim() : (callerIp ?? '')
  const port = b.port === undefined ? 22 : Number(b.port)
  const user = typeof b.user === 'string' && b.user.trim() ? b.user.trim() : 'root'
  if (!HOSTNAME.test(host)) return { error: 'host: an address or a host name' }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'port: 1…65535' }
  if (!USER.test(user)) return { error: 'user: not a valid user name' }
  const raw = Array.isArray(b.hostKeys) ? b.hostKeys.slice(0, 8) : []
  const hostKeys = raw.flatMap((k) => {
    if (typeof k !== 'string') return []
    const [type, blob] = k.trim().split(/\s+/)
    return type && blob && KEY_TYPES.has(type) && BLOB.test(blob) ? [{ type, blob }] : []
  })
  if (!hostKeys.length) return { error: 'hostKeys: at least one public host key of a type the terminal can check' }
  return { offer: { host, port, user, hostKeys } }
}

/** a terminal name from the server's host name: the first label, in the alphabet aliases allow */
export function aliasFor(hostname: string): string {
  const a = hostname.split('.')[0].toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^[-_]+/, '').slice(0, 28)
  return a || 'server'
}

const keyName = (host: string, port: number) => (port === 22 ? host : `[${host}]:${port}`)

/** host keys for a name nobody has on file yet; an address already known is left exactly as it is */
export function rememberHostKeys(host: string, port: number, keys: TerminalOffer['hostKeys'], file = KNOWN_HOSTS): 'written' | 'known' {
  const name = keyName(host, port)
  let lines: string[] = []
  try { lines = readFileSync(file, 'utf8').split('\n') } catch { /* no file yet */ }
  const known = lines.some((l) => { const f = l.trim().split(/\s+/); return f.length >= 3 && !f[0].startsWith('#') && f[0].split(',').includes(name) })
  if (known) return 'known'
  appendFileSync(file, keys.map((k) => `${name} ${k.type} ${k.blob}\n`).join(''), { mode: 0o600 })
  return 'written'
}

export type RegisterResult =
  | { ok: true; alias: string; hostKeys: 'written' | 'known' }
  | { ok: false; status: number; error: string }

export async function registerAgentTerminal(agent: { id: string; hostname: string }, offer: TerminalOffer): Promise<RegisterResult> {
  // agentId null spelled out: "not this agent" in SQL leaves out the rows with no agent — the hand-made ones,
  // which are exactly the ones this check is for
  const clash = await prisma.terminalHost.findFirst({ where: { host: offer.host, port: offer.port, OR: [{ agentId: null }, { agentId: { not: agent.id } }] } })
  if (clash) return { ok: false, status: 409, error: `${offer.host}:${offer.port} is already in the terminal as "${clash.alias}"` }

  const mine = await prisma.terminalHost.findUnique({ where: { agentId: agent.id } })
  let alias = mine?.alias
  if (!alias) {
    const base = aliasFor(agent.hostname)
    alias = base
    for (let n = 2; await prisma.terminalHost.findUnique({ where: { alias } }); n++) alias = `${base}-${n}`
  }
  const data = { host: offer.host, port: offer.port, user: offer.user, note: 'registered by its agent' }
  if (mine) await prisma.terminalHost.update({ where: { id: mine.id }, data })
  else await prisma.terminalHost.create({ data: { ...data, alias, agentId: agent.id, createdBy: `agent ${agent.hostname}`.slice(0, 64) } })

  return { ok: true, alias, hostKeys: rememberHostKeys(offer.host, offer.port, offer.hostKeys) }
}
