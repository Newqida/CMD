// Switch port control over SNMP (HP ProCurve and other switches with IF-MIB): the port name (ifAlias) and
// on/off (ifAdminStatus). Port number = ifIndex, as on the ProCurve 2600 series and in sw-textfile.py.
// Writes need a write community: SWITCH_SNMP_WRITE in .env (read stays with sw-textfile's read-only one);
// the address — SWITCH_SNMP_HOST, otherwise the switch's ip from site.json → devices (never from the equipment
// registry: editors can write it, and the community strings must only go where an admin pointed them).
// Port VLANs (Q-BRIDGE-MIB): a port is untagged in at most one VLAN (access) and tagged in any number (trunk).
// One SNMP set rewrites the member/untagged bitmaps of every VLAN whose bits change, then the result is read back.
// Every change is admin-only (the API checks the role) and written to the audit log.
import snmp from 'net-snmp'
import { loadInventory } from '@/lib/inventory'

const IF_ALIAS = '1.3.6.1.2.1.31.1.1.1.18'
const IF_ADMIN = '1.3.6.1.2.1.2.2.1.7'
const MAX_PORT = 64
const NAME_MAX = 64
const Q_NAME = '1.3.6.1.2.1.17.7.1.4.3.1.1'
const Q_EGRESS = '1.3.6.1.2.1.17.7.1.4.3.1.2'
const Q_UNTAGGED = '1.3.6.1.2.1.17.7.1.4.3.1.4'
const Q_ROW = '1.3.6.1.2.1.17.7.1.4.3.1.5'
const CREATE_AND_GO = 4
const DESTROY = 6

export function switchWriteEnabled(): boolean {
  return !!process.env.SWITCH_SNMP_WRITE
}

function target(): string {
  const host = process.env.SWITCH_SNMP_HOST || loadInventory().siteDevices?.find(d => d.kind === 'switch')?.ip
  if (!host) throw new Error('switch address unknown (SWITCH_SNMP_HOST or site.json devices)')
  return host
}

function session(community: string) {
  return snmp.createSession(target(), community, { version: snmp.Version2c, timeout: 4000, retries: 1 })
}

function checkPort(port: number) {
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) throw new Error('bad port')
}

/** Port names and admin state, read with the read community (SWITCH_SNMP_READ, falls back to the write one). */
export async function readPorts(count: number): Promise<{ port: number; name: string; enabled: boolean }[]> {
  const community = process.env.SWITCH_SNMP_READ || process.env.SWITCH_SNMP_WRITE
  if (!community) throw new Error('not configured')
  const ports = Array.from({ length: Math.min(count, MAX_PORT) }, (_, i) => i + 1)
  const s = session(community)
  try {
    const vb = await new Promise<snmp.Varbind[]>((ok, no) => s.get(ports.flatMap(p => [`${IF_ALIAS}.${p}`, `${IF_ADMIN}.${p}`]), (e, v) => (e ? no(e) : ok(v))))
    return ports.map((port, i) => ({ port, name: String(vb[i * 2]?.value ?? ''), enabled: Number(vb[i * 2 + 1]?.value) === 1 }))
  } finally { s.close() }
}

export async function setPort(port: number, change: { name?: string; enabled?: boolean }): Promise<void> {
  checkPort(port)
  const community = process.env.SWITCH_SNMP_WRITE
  if (!community) throw new Error('not configured')
  const vbs: snmp.Varbind[] = []
  if (change.name !== undefined) {
    const name = change.name.replace(/[^\x20-\x7e]/g, '').slice(0, NAME_MAX)
    vbs.push({ oid: `${IF_ALIAS}.${port}`, type: snmp.ObjectType.OctetString, value: name })
  }
  if (change.enabled !== undefined) vbs.push({ oid: `${IF_ADMIN}.${port}`, type: snmp.ObjectType.Integer, value: change.enabled ? 1 : 2 })
  if (!vbs.length) throw new Error('nothing to change')
  const s = session(community)
  try {
    const res = await new Promise<snmp.Varbind[]>((ok, no) => s.set(vbs, (e, v) => (e ? no(e) : ok(v))))
    const bad = res.find(v => snmp.isVarbindError(v))
    if (bad) throw new Error(snmp.varbindError(bad))
  } finally { s.close() }
}

// ---------------------------------------------------------------- VLAN

export interface SwitchVlan { id: number; name: string; members: number[]; untagged: number[] }
interface VlanRaw { id: number; name: string; egress: Buffer; untagged: Buffer }

const bitsOf = (buf: Buffer): number[] => {
  const out: number[] = []
  for (let i = 0; i < buf.length; i++) for (let b = 0; b < 8; b++) if (buf[i] & (0x80 >> b)) out.push(i * 8 + b + 1)
  return out
}
/** a copy of the port bitmap with `port` set or cleared (port 1 = the high bit of the first byte) */
function withBit(buf: Buffer, port: number, on: boolean): Buffer {
  const out = Buffer.from(buf)
  const i = Math.floor((port - 1) / 8), mask = 0x80 >> ((port - 1) % 8)
  if (i >= out.length) throw new Error('port outside the VLAN bitmap')
  out[i] = on ? out[i] | mask : out[i] & ~mask
  return out
}

function walk(s: snmp.Session, oid: string): Promise<snmp.Varbind[]> {
  return new Promise((ok, no) => {
    const out: snmp.Varbind[] = []
    s.subtree(oid, 20, (vbs: snmp.Varbind[]) => { out.push(...vbs) }, (e?: Error) => (e ? no(e) : ok(out)))
  })
}
const lastId = (oid: string) => Number(oid.split('.').pop())

async function readVlansRaw(s: snmp.Session): Promise<VlanRaw[]> {
  const [names, egress, untagged] = await Promise.all([walk(s, Q_NAME), walk(s, Q_EGRESS), walk(s, Q_UNTAGGED)])
  const buf = (list: snmp.Varbind[], id: number) => Buffer.from((list.find(v => lastId(v.oid) === id)?.value as Buffer | undefined) ?? Buffer.alloc(0))
  return names.map(n => { const id = lastId(n.oid); return { id, name: String(n.value ?? ''), egress: buf(egress, id), untagged: buf(untagged, id) } })
}

/** The switch's VLANs with their member and untagged ports. */
export async function readVlans(): Promise<SwitchVlan[]> {
  const community = process.env.SWITCH_SNMP_READ || process.env.SWITCH_SNMP_WRITE
  if (!community) throw new Error('not configured')
  const s = session(community)
  try {
    return (await readVlansRaw(s)).map(v => ({ id: v.id, name: v.name, members: bitsOf(v.egress), untagged: bitsOf(v.untagged) }))
  } finally { s.close() }
}

/** Set a port's VLANs: `untagged` — the access VLAN (or null for none), `tagged` — trunk VLANs. */
export async function setPortVlans(port: number, untagged: number | null, tagged: number[]): Promise<void> {
  checkPort(port)
  const community = process.env.SWITCH_SNMP_WRITE
  if (!community) throw new Error('not configured')
  const ids = [...(untagged === null ? [] : [untagged]), ...tagged]
  if (ids.some(id => !Number.isInteger(id) || id < 1 || id > 4094)) throw new Error('bad vlan')
  if (untagged !== null && tagged.includes(untagged)) throw new Error('a vlan cannot be untagged and tagged at once')
  const s = session(community)
  try {
    const raw = await readVlansRaw(s)
    for (const id of ids) if (!raw.some(v => v.id === id)) throw new Error(`vlan ${id} does not exist on the switch`)
    const vbs: snmp.Varbind[] = []
    // add first, remove after: the port never ends up in no VLAN halfway through
    const order = [...raw].sort((a, b) => Number(ids.includes(b.id)) - Number(ids.includes(a.id)))
    for (const v of order) {
      const member = ids.includes(v.id), untag = v.id === untagged
      const egress = withBit(v.egress, port, member), untaggedBits = withBit(v.untagged, port, untag)
      if (member) {
        if (!egress.equals(v.egress)) vbs.push({ oid: `${Q_EGRESS}.${v.id}`, type: snmp.ObjectType.OctetString, value: egress })
        if (!untaggedBits.equals(v.untagged)) vbs.push({ oid: `${Q_UNTAGGED}.${v.id}`, type: snmp.ObjectType.OctetString, value: untaggedBits })
      } else {
        if (!untaggedBits.equals(v.untagged)) vbs.push({ oid: `${Q_UNTAGGED}.${v.id}`, type: snmp.ObjectType.OctetString, value: untaggedBits })
        if (!egress.equals(v.egress)) vbs.push({ oid: `${Q_EGRESS}.${v.id}`, type: snmp.ObjectType.OctetString, value: egress })
      }
    }
    if (!vbs.length) throw new Error('nothing to change')
    const res = await new Promise<snmp.Varbind[]>((ok, no) => s.set(vbs, (e, v) => (e ? no(e) : ok(v))))
    const bad = res.find(v => snmp.isVarbindError(v))
    if (bad) throw new Error(snmp.varbindError(bad))
    const after = (await readVlansRaw(s)).map(v => ({ id: v.id, m: bitsOf(v.egress).includes(port), u: bitsOf(v.untagged).includes(port) }))
    const ok = after.every(v => v.m === ids.includes(v.id) && v.u === (v.id === untagged))
    if (!ok) throw new Error('the switch did not apply the change exactly')
  } finally { s.close() }
}

/** Remove a VLAN from the switch (not VLAN 1). Its ports drop out of it. */
export async function deleteVlan(id: number): Promise<void> {
  const community = process.env.SWITCH_SNMP_WRITE
  if (!community) throw new Error('not configured')
  if (!Number.isInteger(id) || id < 2 || id > 4094) throw new Error('vlan 1 cannot be removed')
  const s = session(community)
  try {
    await new Promise<snmp.Varbind[]>((ok, no) => s.set([{ oid: `${Q_ROW}.${id}`, type: snmp.ObjectType.Integer, value: DESTROY }], (e, v) => (e ? no(e) : ok(v))))
  } finally { s.close() }
}

const VLAN_NAME = /^[\w .-]{1,32}$/

/** Create a VLAN on the switch (no ports in it yet). Admin. */
export async function createVlan(id: number, name: string): Promise<void> {
  const community = process.env.SWITCH_SNMP_WRITE
  if (!community) throw new Error('not configured')
  if (!Number.isInteger(id) || id < 2 || id > 4094) throw new Error('vlan id must be 2…4094')
  if (!VLAN_NAME.test(name)) throw new Error('name: letters, digits, space . _ -, up to 32')
  const s = session(community)
  try {
    if ((await readVlansRaw(s)).some(v => v.id === id)) throw new Error(`vlan ${id} already exists`)
    const set = (vbs: snmp.Varbind[]) => new Promise<snmp.Varbind[]>((ok, no) => s.set(vbs, (e, v) => (e ? no(e) : ok(v))))
    await set([{ oid: `${Q_ROW}.${id}`, type: snmp.ObjectType.Integer, value: CREATE_AND_GO }])
    await set([{ oid: `${Q_NAME}.${id}`, type: snmp.ObjectType.OctetString, value: name }])
  } finally { s.close() }
}
