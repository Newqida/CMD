// Which piece of iron a server is, and which registry device that iron already is.
//
// Until now somebody typed CMD_DEVICE on the server to say "this host is the device called srv-01 in the
// registry". That is a line of configuration whose only purpose is to repeat something both sides already
// know: the chassis serial is in the snapshot, and it is in the registry device. So the hub matches them
// (platform plan, stage 4) and the line disappears.
//
// What this deliberately does NOT do is merge two servers on its own. The same iron under a second name is
// shown to a person instead: a badly cloned virtual machine can carry its template's SMBIOS UUID, and a hub
// that silently merged on a match would let one machine take over another's history.
import { prisma } from './prisma'
import { logger } from './logger'
import { canSeeSite, type Access } from './access'

export interface ChassisInfo {
  vendor: string
  model: string
  serial: string
  uuid: string
}

export interface ChassisNote {
  /** the registry device this server bound itself to just now, when it did */
  boundDeviceId?: number
  /** another server with the same iron: a person decides what that means */
  twinHostname?: string
}

/** A serial is compared as iron, not as text: vendors pad and case them differently in different places. */
const key = (v: string): string => v.trim().toUpperCase()

/** Serials that identify nothing. Boards ship with these, and matching on them would bind half a rack to
 * one device. */
const EMPTY_SERIALS = new Set([
  '', 'NONE', 'N/A', 'NA', 'NOT SPECIFIED', 'NOT AVAILABLE', 'TO BE FILLED BY O.E.M.',
  'DEFAULT STRING', 'SYSTEM SERIAL NUMBER', 'UNKNOWN', '0', '0000000', '123456789',
  'INVALID', 'EMPTY',
])

export const usableSerial = (v: string | null | undefined): string | null => {
  const k = key(v ?? '')
  return k && !EMPTY_SERIALS.has(k) ? k : null
}

/** A UUID of all zeroes is what a board with nothing set answers. */
export const usableUuid = (v: string | null | undefined): string | null => {
  const k = key(v ?? '')
  if (!k || /^[0-]+$/.test(k)) return null
  return /^[0-9A-F-]{8,64}$/.test(k) ? k : null
}

/**
 * Records the iron behind a server and, when it recognises it, binds the server to its registry device.
 * Called after every snapshot: a machine whose board was replaced says so by itself next time.
 */
export async function noteChassis(agentId: string, hostname: string, system?: ChassisInfo, virtual = false): Promise<ChassisNote> {
  const serial = usableSerial(system?.serial)
  const uuid = usableUuid(system?.uuid)
  if (!serial && !uuid) {
    // a container that once reported its host's chassis (agents before 0.2.0) lets go of it, or the host
    // itself would come up as the second machine with the same iron
    if (virtual) await prisma.agent.updateMany({ where: { id: agentId, OR: [{ chassisSerial: { not: null } }, { chassisUuid: { not: null } }] }, data: { chassisSerial: null, chassisUuid: null } })
    return {}
  }

  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { chassisSerial: true, chassisUuid: true, deviceId: true },
  })
  if (!agent) return {}

  if (agent.chassisSerial !== serial || agent.chassisUuid !== uuid) {
    await prisma.agent.update({ where: { id: agentId }, data: { chassisSerial: serial, chassisUuid: uuid } })
  }

  const note: ChassisNote = {}
  if (agent.deviceId === null) {
    const deviceId = await deviceForSerial(serial)
    if (deviceId !== null) {
      // A device already answered for by another live server is not free to take. Two servers on one
      // device would mean one device holding both their disks and both their cards, and the registry
      // would be wrong in a way nobody would think to check. The twin line below says what happened.
      const taken = await prisma.agent.findFirst({
        where: { id: { not: agentId }, deviceId, revokedAt: null },
        select: { hostname: true },
      })
      if (taken) {
        logger.warn({ audit: 'agent-device', agent: agentId, device: deviceId, held: taken.hostname },
          'that registry device already answers for another server — binding nothing')
      } else {
        await prisma.agent.update({ where: { id: agentId }, data: { deviceId } })
        note.boundDeviceId = deviceId
        logger.info({ audit: 'agent-device', agent: agentId, device: deviceId, serial }, 'server bound to its registry device by serial')
      }
    }
  }

  const twin = await twinOf(agentId, serial, uuid)
  if (twin) {
    note.twinHostname = twin
    logger.warn({ audit: 'agent-device', agent: agentId, hostname, twin }, 'the same iron reports under two names')
  }
  return note
}

/** Ties a server to the registry device a person just made for it — only a free server of a site they see. */
export async function bindAgent(agentId: string, deviceId: number, access: Access): Promise<boolean> {
  const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { deviceId: true, siteRefId: true, revokedAt: true } })
  if (!agent || agent.deviceId !== null || agent.revokedAt || !canSeeSite(access, agent.siteRefId)) return false
  await prisma.agent.update({ where: { id: agentId }, data: { deviceId } })
  logger.info({ audit: 'agent-device', agent: agentId, device: deviceId }, 'server bound to the registry device made for it')
  return true
}

/**
 * The registry device with this serial — but only when there is exactly one. Two devices carrying the same
 * serial is a mistake in the registry, and guessing between them would hide it.
 */
async function deviceForSerial(serial: string | null): Promise<number | null> {
  if (!serial) return null
  const matches = await prisma.device.findMany({
    where: { serial: { not: null } },
    select: { id: true, serial: true },
  })
  const same = matches.filter((d) => usableSerial(d.serial) === serial)
  if (same.length !== 1) {
    if (same.length > 1) {
      logger.warn({ audit: 'agent-device', serial, devices: same.map((d) => d.id) }, 'more than one registry device carries this serial — binding nothing')
    }
    return null
  }
  return same[0].id
}

/** Another server, not revoked, whose iron looks like this one's. */
async function twinOf(agentId: string, serial: string | null, uuid: string | null): Promise<string | null> {
  const or = []
  if (serial) or.push({ chassisSerial: serial })
  if (uuid) or.push({ chassisUuid: uuid })
  if (or.length === 0) return null
  const other = await prisma.agent.findFirst({
    where: { id: { not: agentId }, revokedAt: null, OR: or },
    select: { hostname: true },
    orderBy: { lastSeenAt: 'desc' },
  })
  return other?.hostname ?? null
}

/** The slug of the registry device a server is bound to, for the hosts discovery knows about. Empty map
 * when nothing is bound — discovery then falls back to CMD_DEVICE and the hostname, as it always did. */
export async function boundDeviceSlugs(): Promise<Map<string, string>> {
  const rows = await prisma.agent.findMany({
    where: { deviceId: { not: null }, revokedAt: null },
    select: { hostname: true, deviceId: true },
  })
  if (rows.length === 0) return new Map()
  const devices = await prisma.device.findMany({
    where: { id: { in: rows.map((r) => r.deviceId as number) } },
    select: { id: true, slug: true },
  })
  const slugById = new Map(devices.map((d) => [d.id, d.slug]))
  const out = new Map<string, string>()
  for (const row of rows) {
    const slug = slugById.get(row.deviceId as number)
    if (slug) out.set(row.hostname, slug)
  }
  return out
}
