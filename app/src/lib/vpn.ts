import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { prisma } from './prisma'
import { logger } from './logger'

// The private link to agents (INSTALL.md, "A private link to agents"; scripts/vpn.sh on the host).
//
// What this file may touch is deliberately small. It reads the hub's PUBLIC key, and it writes one file:
// the list of peers, which holds public keys and addresses and nothing else. The hub's private key lives
// beside it, owned by root, and is never mounted here — so a hole in the application cannot hand anyone
// the tunnel itself.
//
// A peer's private key is generated for one answer and thrown away: it goes to the agent in its enrolment
// reply and is never written down. Losing it is the same as losing the agent's token — enrol again.

/** Where scripts/vpn.sh keeps the hub's public key. Read-only for the application. */
const hubDir = (): string => process.env.CMD_VPN_DIR ?? '/vpn'
/** The one file the application writes: peers the hub itself has issued. */
const peersFile = (): string => process.env.CMD_VPN_PEERS ?? '/vpn-peers/peers.conf'
/** The /24 the tunnel lives in. The hub is .1; peers start at .2. */
const net = (): string => process.env.CMD_VPN_NET ?? '10.77.0'
/** What a peer dials from outside: host:port. Without it an agent would get a config it cannot use. */
const endpoint = (): string => process.env.CMD_VPN_ENDPOINT ?? ''

/** Where scripts/vpn.sh starts handing out addresses; everything below is the hub's to give. */
const MANUAL_FIRST = 200

export const hubAddress = (): string => `${net()}.1`

export function hubPublicKey(): string | null {
  try {
    const key = fs.readFileSync(path.join(hubDir(), 'hub.pub'), 'utf8').trim()
    return key.length > 0 ? key : null
  } catch {
    return null
  }
}

/** Can the hub hand out peers at all? Three things have to be true, and each one is somebody's doing. */
export function vpnReady(): boolean {
  if (!hubPublicKey()) return false          // scripts/vpn.sh init has not run
  if (!endpoint()) return false              // CMD_VPN_ENDPOINT is not set: nowhere for an agent to dial
  try {
    fs.accessSync(path.dirname(peersFile()), fs.constants.W_OK)
    return true
  } catch {
    return false                             // the peers folder is not mounted, or not ours to write
  }
}

/**
 * A WireGuard key pair. X25519 is what WireGuard uses, and Node can make it — so no binary has to exist
 * inside the application container. Both halves are the raw 32 bytes in base64, the way wg(8) prints them.
 */
export function generateKeys(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  const raw = (der: Buffer): string => Buffer.from(der.subarray(der.length - 32)).toString('base64')
  return {
    privateKey: raw(privateKey.export({ type: 'pkcs8', format: 'der' })),
    publicKey: raw(publicKey.export({ type: 'spki', format: 'der' })),
  }
}

/**
 * The lowest free address in the /24. The hub holds .1, and the top of the range — .200 upwards — is left
 * to scripts/vpn.sh, so a peer added by hand and a server enrolling cannot be given the same address
 * without the two consulting each other.
 */
async function nextAddress(): Promise<string | null> {
  const taken = new Set((await prisma.vpnPeer.findMany({ select: { address: true } })).map((p) => p.address))
  for (let host = 2; host < MANUAL_FIRST; host++) {
    const candidate = `${net()}.${host}`
    if (!taken.has(candidate)) return candidate
  }
  return null
}

/**
 * Rewrites the peer list the tunnel reads. Whole file at a time, from the database, because a list built
 * by appending drifts from what the hub believes the moment one write is lost.
 */
export async function writePeersFile(): Promise<void> {
  const peers = await prisma.vpnPeer.findMany({
    orderBy: { address: 'asc' },
    select: { address: true, publicKey: true, agent: { select: { hostname: true } } },
  })
  const body = peers.map((p) => [
    ``,
    `# ${p.agent.hostname}`,
    `[Peer]`,
    `PublicKey = ${p.publicKey}`,
    `AllowedIPs = ${p.address}/32`,
  ].join('\n')).join('\n')
  const text = [
    '# Peers the hub issued at enrolment. Written by the application from the database — edit nothing',
    '# here; a hand-added peer belongs in manual.conf, which this file never touches.',
    body,
    '',
  ].join('\n')
  const file = peersFile()
  // Written beside and renamed: the tunnel watches this file, and half a file is a configuration it would
  // refuse — leaving the peers that already work without a reload they expected.
  const tmp = `${file}.new`
  // 0644, not 0640: this file is written by the application as uid 1001 and read by the tunnel container,
  // which runs as root with every capability dropped — DAC_OVERRIDE included — so to it the group bits
  // belong to someone else and only "other" is left. There is nothing secret in it either: public keys
  // and tunnel addresses, inside data/vpn, a folder owned by root and closed to everyone else.
  fs.writeFileSync(tmp, text, { mode: 0o644 })
  fs.renameSync(tmp, file)
}

export type IssuedPeer = {
  address: string
  privateKey: string
  hubPublicKey: string
  hubAddress: string
  endpoint: string
}

/**
 * Gives one agent its place in the tunnel. Enrolling again replaces the peer: the agent could not have
 * kept a key nobody wrote down, so the old public key is of no further use to anyone.
 * Returns null when the tunnel is not set up, which is the ordinary case and not an error.
 */
export async function issuePeer(agentId: string): Promise<IssuedPeer | null> {
  if (!vpnReady()) return null
  const hub = hubPublicKey()
  if (!hub) return null

  const existing = await prisma.vpnPeer.findUnique({ where: { agentId }, select: { address: true } })
  const address = existing?.address ?? (await nextAddress())
  if (!address) {
    logger.warn({ audit: 'vpn-peer', agent: agentId }, 'no free address left in the tunnel range')
    return null
  }

  const keys = generateKeys()
  try {
    await prisma.vpnPeer.upsert({
      where: { agentId },
      create: { agentId, address, publicKey: keys.publicKey },
      update: { publicKey: keys.publicKey, issuedAt: new Date() },
    })
  } catch (e) {
    logger.warn({ audit: 'vpn-peer', agent: agentId, err: (e as Error).message }, 'could not record a tunnel peer')
    return null
  }
  try {
    await writePeersFile()
  } catch (e) {
    // The row is of no use to anybody if the tunnel never learns of it: the agent would be holding a key
    // the hub does not let in, and the address would be spoken for. So it goes back out again.
    await prisma.vpnPeer.deleteMany({ where: { agentId } }).catch(() => undefined)
    logger.warn({ audit: 'vpn-peer', agent: agentId, err: (e as Error).message }, 'the tunnel peer was withdrawn: its list could not be written')
    return null
  }
  logger.info({ audit: 'vpn-peer', agent: agentId, address }, 'tunnel peer issued')
  return { address, privateKey: keys.privateKey, hubPublicKey: hub, hubAddress: hubAddress(), endpoint: endpoint() }
}

/** Revoking an agent closes its tunnel as well — one act in the interface, not two. */
export async function removePeer(agentId: string): Promise<void> {
  const gone = await prisma.vpnPeer.deleteMany({ where: { agentId } })
  if (gone.count === 0) return
  try {
    await writePeersFile()
    logger.info({ audit: 'vpn-peer', agent: agentId }, 'tunnel peer removed')
  } catch (e) {
    logger.warn({ audit: 'vpn-peer', agent: agentId, err: (e as Error).message }, 'peer removed from the database, but the tunnel file could not be rewritten')
  }
}
