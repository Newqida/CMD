// ICMP checks set on device pages: one per inventory device. Stored in app_settings. CMD pings them itself (lib/pinger.ts);
// a site with a Prometheus of its own may read them through /api/sync/probes instead (http_sd_configs, job blackbox-icmp-cmd).
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'

export interface IcmpProbe { deviceId: number; device: string; target: string }

const KEY = 'icmpProbes'
// an IPv4 address or a host name — nothing that could reach the shell or the URL of the probe
const TARGET_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}|[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*)$/i

export const validTarget = (t: string): boolean => t.length <= 253 && TARGET_RE.test(t)

export async function loadProbes(): Promise<IcmpProbe[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
  if (!row) return []
  try {
    const list = JSON.parse(row.value) as IcmpProbe[]
    return Array.isArray(list) ? list.filter((p) => Number.isInteger(p.deviceId) && validTarget(String(p.target))) : []
  } catch { return [] }
}

/** sets (target) or removes (null) the check of one device */
export async function setProbe(deviceId: number, device: string, target: string | null, user: string): Promise<IcmpProbe[]> {
  const rest = (await loadProbes()).filter((p) => p.deviceId !== deviceId)
  const next = target ? [...rest, { deviceId, device, target }] : rest
  const value = JSON.stringify(next)
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value, updatedBy: user }, create: { key: KEY, value, updatedBy: user } })
  logger.info({ audit: 'icmp-probe', user, deviceId, target }, target ? 'icmp check set' : 'icmp check removed')
  return next
}
