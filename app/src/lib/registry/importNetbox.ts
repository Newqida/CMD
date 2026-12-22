// Import from NetBox, read-only (phase I5): sites and locations → locations, racks, devices (type, serial, asset tag,
// position), interfaces with MAC, cables between interfaces. Records are matched by slug, so a second import
// updates instead of duplicating. The token is used for this one run and not stored; redirects are refused so the
// token cannot be sent anywhere but the given address. Admin-only (the server fetches an address you give it).
import { prisma } from '@/lib/prisma'
import { createRecord, updateRecord, RegistryError } from './store'
import { normMac } from './fields'

const ACTOR = 'import:netbox'
const PAGE = 500
const MAX_OBJECTS = 20_000

type Obj = Record<string, unknown> & { id: number }
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'item'
const name = (o: unknown) => ((o as { name?: string } | null)?.name ?? '')
const val = (o: unknown) => ((o as { value?: string } | null)?.value ?? '')

const ROLE: Record<string, string> = { server: 'server', storage: 'storage', switch: 'switch', router: 'router', 'access-point': 'ap', ap: 'ap', ups: 'ups', pdu: 'pdu', pc: 'pc', workstation: 'pc', kvm: 'kvm', 'kvm-switch': 'kvm', 'patch-panel': 'patch', patch: 'patch' }
const STATUS: Record<string, string> = { active: 'active', planned: 'planned', staged: 'planned', offline: 'offline', failed: 'offline', decommissioning: 'decommissioned', inventory: 'planned' }

function checkNetboxUrl(raw: string): URL {
  let u: URL
  try { u = new URL(raw) } catch { throw new RegistryError('NetBox URL is not a URL', 400) }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new RegistryError('NetBox URL must be http(s)', 400)
  if (u.username || u.password) throw new RegistryError('put the token in the token field, not in the URL', 400)
  return u
}

async function all(base: URL, path: string, token: string): Promise<Obj[]> {
  const out: Obj[] = []
  let next: string | null = new URL(`${base.pathname.replace(/\/$/, '')}/api/${path}/?limit=${PAGE}`, base).toString()
  while (next) {
    const n: URL = new URL(next)
    if (n.origin !== base.origin) throw new RegistryError('NetBox pointed the next page at another host — stopped', 400)
    const r = await fetch(n, { headers: { Authorization: `Token ${token}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(20_000), cache: 'no-store' })
    if (r.status === 401 || r.status === 403) throw new RegistryError('NetBox refused the token', 400)
    if (!r.ok) throw new RegistryError(`NetBox ${path}: HTTP ${r.status}`, 400)
    const j = (await r.json()) as { results?: Obj[]; next?: string | null }
    out.push(...(j.results ?? []))
    if (out.length > MAX_OBJECTS) throw new RegistryError(`more than ${MAX_OBJECTS} ${path}`, 400)
    next = j.next ?? null
  }
  return out
}

export async function importNetbox(rawUrl: string, token: string): Promise<{ created: number; updated: number; skipped: string[] }> {
  const base = checkNetboxUrl(rawUrl)
  if (!/^[\w.-]{8,200}$/.test(token)) throw new RegistryError('the token looks wrong', 400)
  const [sites, locations, racks, devices, interfaces, cables] = await Promise.all(
    ['dcim/sites', 'dcim/locations', 'dcim/racks', 'dcim/devices', 'dcim/interfaces', 'dcim/cables'].map((p) => all(base, p, token)))
  let created = 0, updated = 0
  const skipped: string[] = []

  async function upsert(e: 'location' | 'rack' | 'device' | 'interface', where: { slug?: string; locationId?: number; name?: string; deviceId?: number }, data: Record<string, unknown>): Promise<number> {
    const found = e === 'location' ? await prisma.location.findUnique({ where: { slug: where.slug as string } })
      : e === 'rack' ? await prisma.rack.findUnique({ where: { locationId_name: { locationId: where.locationId as number, name: where.name as string } } })
      : e === 'device' ? await prisma.device.findUnique({ where: { slug: where.slug as string } })
      : await prisma.interface.findFirst({ where: { deviceId: where.deviceId as number, OR: [{ name: where.name as string }, { systemName: where.name as string }] }, orderBy: { systemName: { sort: 'asc', nulls: 'first' } } })
    if (found) { await updateRecord(e, found.id, data, ACTOR, { manual: false }); updated++; return found.id }
    created++
    return (await createRecord(e, data, ACTOR)).id
  }

  const locOf = new Map<string, number>()   // "site:<id>" / "loc:<id>" → our id
  for (const s of sites) locOf.set(`site:${s.id}`, await upsert('location', { slug: `nb-site-${s.slug ?? s.id}` }, { name: name(s) || `site ${s.id}`, slug: slugOf(`nb-site-${String(s.slug ?? s.id)}`), kind: 'building', address: (s.physical_address as string) || null }))
  // locations can nest: create parents first
  const pending = [...locations]
  for (let guard = 0; pending.length && guard < 64; guard++) {
    for (const l of [...pending]) {
      const parent = l.parent ? locOf.get(`loc:${(l.parent as Obj).id}`) : locOf.get(`site:${(l.site as Obj).id}`)
      if (parent === undefined) continue
      locOf.set(`loc:${l.id}`, await upsert('location', { slug: slugOf(`nb-loc-${String(l.slug ?? l.id)}`) }, { name: name(l), slug: slugOf(`nb-loc-${String(l.slug ?? l.id)}`), kind: 'room', parentId: parent }))
      pending.splice(pending.indexOf(l), 1)
    }
  }
  const rackOf = new Map<number, number>()
  for (const r of racks) {
    const locationId = (r.location ? locOf.get(`loc:${(r.location as Obj).id}`) : undefined) ?? locOf.get(`site:${(r.site as Obj).id}`)
    if (!locationId) { skipped.push(`rack ${name(r)}: no location`); continue }
    rackOf.set(r.id, await upsert('rack', { locationId, name: name(r) }, { name: name(r), locationId, heightU: Math.min(48, Math.max(1, Number(r.u_height) || 42)) }))
  }
  const devOf = new Map<number, number>()
  for (const d of devices) {
    const dn = name(d) || `device-${d.id}`
    const dt = d.device_type as { model?: string; manufacturer?: { name?: string } } | null
    const role = ((d.role ?? d.device_role) as { slug?: string } | null)?.slug ?? ''
    const rackId = d.rack ? rackOf.get((d.rack as Obj).id) ?? null : null
    const locationId = (d.location ? locOf.get(`loc:${(d.location as Obj).id}`) : undefined) ?? locOf.get(`site:${(d.site as Obj).id}`) ?? null
    const pos = d.position === null || d.position === undefined ? null : Math.floor(Number(d.position))
    const slug = slugOf(dn)
    devOf.set(d.id, await upsert('device', { slug }, {
      name: dn, slug, role: ROLE[role] ?? 'other', status: STATUS[val(d.status)] ?? 'active',
      manufacturer: dt?.manufacturer?.name ?? null, model: dt?.model ?? null, serial: (d.serial as string) || null, assetTag: (d.asset_tag as string) || null,
      rackId, locationId: rackId ? undefined : locationId, positionU: rackId && pos && pos >= 1 && pos <= 48 ? pos : null, face: rackId ? (val(d.face) === 'rear' ? 'rear' : 'front') : null,
      monitored: false, tags: ((d.tags as { name?: string }[] | undefined) ?? []).map((t) => t.name ?? '').filter(Boolean).slice(0, 20),
      notes: (d.comments as string) || null,
    }))
  }
  const ifOf = new Map<number, number>()
  for (const i of interfaces) {
    const deviceId = devOf.get((i.device as Obj).id)
    if (!deviceId) continue
    const macRaw = (i.mac_address as string | null) ?? ((i.primary_mac_address as { mac_address?: string } | null)?.mac_address ?? null)
    const mac = macRaw ? normMac(macRaw) : null
    const t = val(i.type)
    const kind = t.startsWith('ieee802.11') ? 'wifi' : /sfp|qsfp|xfp/.test(t) ? 'sfp' : t === 'virtual' || t === 'lag' || t === 'bridge' ? 'virtual' : 'ethernet'
    try {
      ifOf.set(i.id, await upsert('interface', { deviceId, name: name(i) }, { deviceId, name: name(i), kind, mac, ips: [] }))
    } catch (e) {
      // sub-interfaces (eth0.20, eth0:1) share the parent's MAC, which is unique here — keep them without it
      if (!mac || !/already exists: mac/.test((e as Error).message)) { skipped.push(`interface ${name(i)}: ${(e as Error).message}`); continue }
      try { ifOf.set(i.id, await upsert('interface', { deviceId, name: name(i) }, { deviceId, name: name(i), kind, mac: null, ips: [] })) }
      catch (e2) { skipped.push(`interface ${name(i)}: ${(e2 as Error).message}`) }
    }
  }
  for (const c of cables) {
    const end = (side: unknown) => ((side as { object_type?: string; object_id?: number }[] | undefined) ?? []).find((x) => x.object_type === 'dcim.interface')?.object_id
    const a = ifOf.get(end(c.a_terminations) ?? -1), b = ifOf.get(end(c.b_terminations) ?? -1)
    if (!a || !b) continue
    if (await prisma.cable.findFirst({ where: { OR: [{ aInterfaceId: a }, { bInterfaceId: a }, { aInterfaceId: b }, { bInterfaceId: b }] } })) continue
    const type = val(c.type)
    await createRecord('cable', { aInterfaceId: a, bInterfaceId: b, kind: /smf|mmf|fiber|aoc/.test(type) ? 'fiber' : type === 'power' ? 'power' : 'copper', label: (c.label as string) || null, lengthM: c.length_unit && val(c.length_unit) === 'm' ? Number(c.length) || null : null, status: val(c.status) === 'planned' ? 'planned' : 'connected', source: 'manual' }, ACTOR)
    created++
  }
  return { created, updated, skipped: skipped.slice(0, 50) }
}
