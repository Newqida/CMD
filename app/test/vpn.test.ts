import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The private link. Two things are worth pinning down here, because getting either wrong is quiet and
// expensive: the keys have to be what WireGuard accepts, and the peer list the tunnel reads has to be
// exactly what the database says — no more, no fewer, each allowed only its own address.
vi.mock('@/lib/prisma', () => {
  const vpnPeer = { findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() }
  return { prisma: { vpnPeer } }
})
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const { prisma } = await import('@/lib/prisma')
const peer = prisma.vpnPeer as unknown as Record<string, ReturnType<typeof vi.fn>>

let home = ''

beforeEach(() => {
  for (const fn of Object.values(peer)) fn.mockReset()
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cmd-vpn-'))
  fs.mkdirSync(path.join(home, 'pub'))
  fs.mkdirSync(path.join(home, 'peers'))
  fs.writeFileSync(path.join(home, 'pub', 'hub.pub'), 'aGViLXB1YmxpYy1rZXktaW4tYmFzZTY0LXBhZGRpbmc=\n')
  process.env.CMD_VPN_DIR = path.join(home, 'pub')
  process.env.CMD_VPN_PEERS = path.join(home, 'peers', 'peers.conf')
  process.env.CMD_VPN_NET = '10.77.0'
  process.env.CMD_VPN_ENDPOINT = 'cmd.example.com:48400'
})

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
  delete process.env.CMD_VPN_DIR
  delete process.env.CMD_VPN_PEERS
  delete process.env.CMD_VPN_NET
  delete process.env.CMD_VPN_ENDPOINT
})

const vpn = await import('@/lib/vpn')

describe('the hub\'s own end', () => {
  test('a key pair is what wg(8) prints: 32 raw bytes in base64, and the two halves differ', () => {
    const { privateKey, publicKey } = vpn.generateKeys()
    expect(Buffer.from(privateKey, 'base64')).toHaveLength(32)
    expect(Buffer.from(publicKey, 'base64')).toHaveLength(32)
    expect(privateKey).not.toBe(publicKey)
    expect(privateKey).toMatch(/^[A-Za-z0-9+/]{42,43}=$/)
  })

  test('two key pairs in a row are not the same one', () => {
    expect(vpn.generateKeys().privateKey).not.toBe(vpn.generateKeys().privateKey)
  })

  test('the tunnel is ready only when the key, the endpoint and the peers folder are all there', () => {
    expect(vpn.vpnReady()).toBe(true)
    delete process.env.CMD_VPN_ENDPOINT
    expect(vpn.vpnReady()).toBe(false)   // nowhere for an agent to dial
    process.env.CMD_VPN_ENDPOINT = 'cmd.example.com:48400'
    fs.rmSync(path.join(home, 'pub', 'hub.pub'))
    expect(vpn.vpnReady()).toBe(false)   // scripts/vpn.sh init has not run
  })

  test('the hub holds the first address of the range', () => {
    expect(vpn.hubAddress()).toBe('10.77.0.1')
    process.env.CMD_VPN_NET = '192.168.90'
    expect(vpn.hubAddress()).toBe('192.168.90.1')
  })
})

describe('the peer list the tunnel reads', () => {
  test('it is the database, whole, with each peer allowed one address', async () => {
    peer.findMany.mockResolvedValue([
      { address: '10.77.0.2', publicKey: 'AAA=', agent: { hostname: 'srv-01' } },
      { address: '10.77.0.3', publicKey: 'BBB=', agent: { hostname: 'srv-02' } },
    ])
    await vpn.writePeersFile()
    const text = fs.readFileSync(path.join(home, 'peers', 'peers.conf'), 'utf8')
    expect(text).toContain('# srv-01')
    expect(text).toContain('AllowedIPs = 10.77.0.2/32')
    expect(text).toContain('AllowedIPs = 10.77.0.3/32')
    expect(text.match(/\[Peer\]/g)).toHaveLength(2)
    // a /24 here would let one agent answer for the whole tunnel
    expect(text).not.toContain('/24')
  })

  test('a peer that is gone from the database is gone from the file', async () => {
    peer.findMany.mockResolvedValue([{ address: '10.77.0.2', publicKey: 'AAA=', agent: { hostname: 'srv-01' } }])
    await vpn.writePeersFile()
    peer.findMany.mockResolvedValue([])
    await vpn.writePeersFile()
    const text = fs.readFileSync(path.join(home, 'peers', 'peers.conf'), 'utf8')
    expect(text).not.toContain('[Peer]')
    expect(text).not.toContain('srv-01')
  })
})

describe('giving one agent its place', () => {
  test('the lowest free address is handed out, the hub keeping .1', async () => {
    peer.findUnique.mockResolvedValue(null)
    peer.findMany.mockResolvedValue([
      { address: '10.77.0.2', publicKey: 'AAA=', agent: { hostname: 'srv-01' } },
      { address: '10.77.0.3', publicKey: 'BBB=', agent: { hostname: 'srv-02' } },
    ])
    peer.upsert.mockResolvedValue({})
    const issued = await vpn.issuePeer('agent-1')
    expect(issued?.address).toBe('10.77.0.4')
    expect(issued?.hubAddress).toBe('10.77.0.1')
    expect(issued?.endpoint).toBe('cmd.example.com:48400')
  })

  test('a gap left by a revoked agent is filled before the range grows', async () => {
    peer.findUnique.mockResolvedValue(null)
    peer.findMany.mockResolvedValue([
      { address: '10.77.0.2', publicKey: 'AAA=', agent: { hostname: 'srv-01' } },
      { address: '10.77.0.4', publicKey: 'CCC=', agent: { hostname: 'srv-03' } },
    ])
    peer.upsert.mockResolvedValue({})
    expect((await vpn.issuePeer('agent-1'))?.address).toBe('10.77.0.3')
  })

  test('enrolling again keeps the address and replaces the key', async () => {
    peer.findUnique.mockResolvedValue({ address: '10.77.0.7' })
    peer.findMany.mockResolvedValue([])
    peer.upsert.mockResolvedValue({})
    const again = await vpn.issuePeer('agent-1')
    expect(again?.address).toBe('10.77.0.7')
    const written = peer.upsert.mock.calls[0][0]
    expect(written.update.publicKey).toBeTruthy()
    expect(written.create.publicKey).toBeTruthy()
  })

  test('the private key goes to the agent and is never written down', async () => {
    peer.findUnique.mockResolvedValue(null)
    peer.findMany.mockResolvedValue([])
    peer.upsert.mockResolvedValue({})
    const issued = await vpn.issuePeer('agent-1')
    expect(issued?.privateKey).toBeTruthy()
    const stored = JSON.stringify(peer.upsert.mock.calls[0][0])
    expect(stored).not.toContain(issued!.privateKey)
    const text = fs.readFileSync(path.join(home, 'peers', 'peers.conf'), 'utf8')
    expect(text).not.toContain(issued!.privateKey)
  })

  test('a peer the tunnel could not be told about is withdrawn rather than left dangling', async () => {
    peer.findUnique.mockResolvedValue(null)
    peer.findMany.mockResolvedValue([])
    peer.upsert.mockResolvedValue({})
    peer.deleteMany.mockResolvedValue({ count: 1 })
    // the write itself fails: a folder standing where the file is written is the cheapest way to say so
    fs.mkdirSync(path.join(home, 'peers', 'peers.conf.new'))
    expect(await vpn.issuePeer('agent-1')).toBeNull()
    expect(peer.deleteMany).toHaveBeenCalledWith({ where: { agentId: 'agent-1' } })
  })

  test('a hub without a tunnel hands out nothing, and that is not an error', async () => {
    delete process.env.CMD_VPN_ENDPOINT
    expect(await vpn.issuePeer('agent-1')).toBeNull()
    expect(peer.upsert).not.toHaveBeenCalled()
  })

  test('revoking an agent takes its peer out of the file as well', async () => {
    peer.deleteMany.mockResolvedValue({ count: 1 })
    peer.findMany.mockResolvedValue([])
    await vpn.removePeer('agent-1')
    expect(peer.deleteMany).toHaveBeenCalledWith({ where: { agentId: 'agent-1' } })
    expect(fs.existsSync(path.join(home, 'peers', 'peers.conf'))).toBe(true)
  })

  test('an agent that never had a peer leaves the file untouched', async () => {
    peer.deleteMany.mockResolvedValue({ count: 0 })
    await vpn.removePeer('agent-1')
    expect(peer.findMany).not.toHaveBeenCalled()
  })
})
