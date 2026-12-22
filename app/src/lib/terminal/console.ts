// The console of a switch: which address the terminal bridge may open for whom (terminal/console.js asks before every
// connection). Only the switches the collectors read, only for an admin who runs that site.
import { prisma } from '@/lib/prisma'
import { accessOf, canControlSite } from '@/lib/access'
import { hasRole } from '@/lib/auth'
import { moduleOn } from '@/lib/inventory'

export interface ConsoleTarget { name: string; host: string; via: { host: string; port: number; user: string; keyFile: string | null } | null }

/** an address as a person typed it, without the SNMP port */
export const hostOf = (address: string): string => /^\[([^\]]+)\](?::\d+)?$/.exec(address)?.[1] ?? (address.split(':').length === 2 ? address.split(':')[0] : address)

export async function consoleTarget(sourceId: string, userId: string): Promise<ConsoleTarget | { error: string }> {
  const no = { error: 'This switch is not available' }
  if (!moduleOn('terminal') || !sourceId || !userId) return no
  const [user, src] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    prisma.source.findFirst({ where: { id: sourceId, kind: 'snmp' }, select: { name: true, address: true, siteId: true, site: { select: { isDefault: true } }, collector: { select: { name: true, hostname: true, terminalHost: { select: { host: true, port: true, user: true, keyFile: true } } } } } }),
  ])
  if (!user || !src || !hasRole(user.role, 'admin') || !canControlSite(await accessOf(userId), src.siteId)) return no
  const via = src.collector.terminalHost
  // a private address of another site may be another machine here, and a password would be typed to it
  if (!via && !src.site.isDefault) return { error: `This switch is on another site. Add its collector ${src.collector.name || src.collector.hostname} to the terminal first: sudo cmd-agent-setup-terminal` }
  return { name: src.name || src.address, host: hostOf(src.address), via }
}
