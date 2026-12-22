// Equipment registry (docs/INVENTORY-PLAN.md): the fields of every entity as data — one validator for create
// and edit, shared by the API and the forms. Client-safe (no database imports).

export const ENTITIES = ['location', 'rack', 'device', 'interface', 'component', 'cable'] as const
export type Entity = (typeof ENTITIES)[number]

const LOCATION_KINDS = ['company', 'city', 'building', 'room', 'other'] as const
export const DEVICE_ROLES = ['server', 'storage', 'switch', 'router', 'ap', 'ups', 'pdu', 'kvm', 'patch', 'pc', 'other'] as const
export const DEVICE_STATUSES = ['planned', 'active', 'offline', 'decommissioned'] as const
const FACES = ['front', 'rear'] as const
const IFACE_KINDS = ['ethernet', 'bmc', 'sfp', 'wifi', 'usb', 'sas', 'power', 'virtual'] as const
const COMPONENT_KINDS = ['disk', 'cpu', 'ram', 'psu', 'nic', 'card', 'fan', 'other'] as const
const COMPONENT_STATUSES = ['active', 'spare', 'failed', 'removed'] as const
export const CABLE_KINDS = ['copper', 'fiber', 'sas', 'usb', 'power', 'other'] as const
export const CABLE_STATUSES = ['planned', 'connected'] as const

export type Field =
  | { name: string; type: 'text'; max: number; required?: boolean; multiline?: boolean }
  | { name: string; type: 'slug'; required: true }
  | { name: string; type: 'enum'; values: readonly string[]; default: string }
  | { name: string; type: 'int'; min: number; max: number; required?: boolean }
  | { name: string; type: 'float'; min: number; max: number }
  | { name: string; type: 'bool'; default: boolean }
  | { name: string; type: 'tags' }
  | { name: string; type: 'ips' }
  | { name: string; type: 'mac' }
  | { name: string; type: 'ref'; entity: Entity; required?: boolean }
  | { name: string; type: 'json' }

const NOTES: Field = { name: 'notes', type: 'text', max: 4000, multiline: true }

export const FIELDS: Record<Entity, Field[]> = {
  location: [
    { name: 'name', type: 'text', max: 120, required: true },
    { name: 'slug', type: 'slug', required: true },
    { name: 'kind', type: 'enum', values: LOCATION_KINDS, default: 'room' },
    { name: 'parentId', type: 'ref', entity: 'location' },
    { name: 'address', type: 'text', max: 300 },
    NOTES,
  ],
  rack: [
    { name: 'name', type: 'text', max: 120, required: true },
    { name: 'locationId', type: 'ref', entity: 'location', required: true },
    { name: 'heightU', type: 'int', min: 1, max: 48 },
    NOTES,
  ],
  device: [
    { name: 'name', type: 'text', max: 120, required: true },
    { name: 'slug', type: 'slug', required: true },
    { name: 'role', type: 'enum', values: DEVICE_ROLES, default: 'other' },
    { name: 'status', type: 'enum', values: DEVICE_STATUSES, default: 'active' },
    { name: 'templateId', type: 'text', max: 80 },
    { name: 'manufacturer', type: 'text', max: 120 },
    { name: 'model', type: 'text', max: 120 },
    { name: 'serial', type: 'text', max: 120 },
    { name: 'assetTag', type: 'text', max: 80 },
    { name: 'locationId', type: 'ref', entity: 'location' },
    { name: 'rackId', type: 'ref', entity: 'rack' },
    { name: 'positionU', type: 'int', min: 1, max: 48 },
    { name: 'rackMm', type: 'int', min: 0, max: 440 },
    { name: 'face', type: 'enum', values: ['', ...FACES], default: '' },
    { name: 'monitored', type: 'bool', default: false },
    { name: 'metrics', type: 'json' },
    { name: 'layout', type: 'json' },
    { name: 'tags', type: 'tags' },
    NOTES,
  ],
  interface: [
    { name: 'deviceId', type: 'ref', entity: 'device', required: true },
    { name: 'name', type: 'text', max: 80, required: true },
    { name: 'kind', type: 'enum', values: IFACE_KINDS, default: 'ethernet' },
    { name: 'mac', type: 'mac' },
    { name: 'ips', type: 'ips' },
    { name: 'vlan', type: 'int', min: 0, max: 4094 },
  ],
  component: [
    { name: 'deviceId', type: 'ref', entity: 'device', required: true },
    { name: 'kind', type: 'enum', values: COMPONENT_KINDS, default: 'disk' },
    { name: 'slot', type: 'text', max: 40 },
    { name: 'manufacturer', type: 'text', max: 120 },
    { name: 'model', type: 'text', max: 120 },
    { name: 'serial', type: 'text', max: 120 },
    { name: 'wwn', type: 'text', max: 64 },
    { name: 'sizeBytes', type: 'float', min: 0, max: 1e18 },
    { name: 'status', type: 'enum', values: COMPONENT_STATUSES, default: 'active' },
    NOTES,
  ],
  cable: [
    { name: 'aInterfaceId', type: 'ref', entity: 'interface', required: true },
    { name: 'bInterfaceId', type: 'ref', entity: 'interface', required: true },
    { name: 'kind', type: 'enum', values: CABLE_KINDS, default: 'copper' },
    { name: 'label', type: 'text', max: 80 },
    { name: 'lengthM', type: 'float', min: 0, max: 10_000 },
    { name: 'status', type: 'enum', values: CABLE_STATUSES, default: 'connected' },
    NOTES,
  ],
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/
const MAC_RE = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/
const IP_RE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$|^[0-9a-f:]+(\/\d{1,3})?$/i

export const normMac = (v: string) => v.trim().toLowerCase().replace(/-/g, ':')

export type Parsed = { data: Record<string, unknown>; error?: undefined } | { data?: undefined; error: string }

/**
 * Validates a request body against the entity's fields. `partial` (edit): only the fields present are checked
 * and returned; missing required fields are an error only on create. Unknown keys are ignored.
 */
export function parseFields(entity: Entity, body: Record<string, unknown>, partial: boolean): Parsed {
  const data: Record<string, unknown> = {}
  for (const f of FIELDS[entity]) {
    const present = Object.prototype.hasOwnProperty.call(body, f.name)
    if (!present) {
      if (partial) continue
      if ('required' in f && f.required) return { error: `${f.name} is required` }
      if (f.type === 'enum') data[f.name] = f.default === '' ? null : f.default
      if (f.type === 'bool') data[f.name] = f.default
      if (f.type === 'tags' || f.type === 'ips') data[f.name] = []
      continue
    }
    const v = body[f.name]
    const empty = v === null || v === undefined || v === ''
    switch (f.type) {
      case 'text': {
        if (empty) { if (f.required) return { error: `${f.name} is required` }; data[f.name] = null; break }
        if (typeof v !== 'string') return { error: `${f.name} must be text` }
        const s = v.trim()
        if (!s && f.required) return { error: `${f.name} is required` }
        if (s.length > f.max) return { error: `${f.name} is too long (max ${f.max})` }
        data[f.name] = s || null
        break
      }
      case 'slug':
        if (typeof v !== 'string' || !SLUG_RE.test(v)) return { error: `${f.name}: lowercase letters, digits, - and _, up to 64` }
        data[f.name] = v
        break
      case 'enum':
        if (empty && f.default === '') { data[f.name] = null; break }
        if (typeof v !== 'string' || !f.values.includes(v)) return { error: `${f.name} must be one of ${f.values.filter(Boolean).join(', ')}` }
        data[f.name] = v
        break
      case 'int':
      case 'float': {
        if (empty) { if (f.type === 'int' && f.required) return { error: `${f.name} is required` }; data[f.name] = null; break }
        const n = typeof v === 'number' ? v : Number(v)
        if (!Number.isFinite(n) || n < f.min || n > f.max || (f.type === 'int' && !Number.isInteger(n))) return { error: `${f.name} must be a number ${f.min}..${f.max}` }
        data[f.name] = n
        break
      }
      case 'bool':
        if (typeof v !== 'boolean') return { error: `${f.name} must be true or false` }
        data[f.name] = v
        break
      case 'tags': {
        const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null
        if (!list || list.some((x) => typeof x !== 'string')) return { error: `${f.name} must be a list of text` }
        const tags = Array.from(new Set((list as string[]).map((x) => x.trim()).filter(Boolean)))
        if (tags.length > 20 || tags.some((x) => x.length > 40)) return { error: `${f.name}: up to 20 tags of 40 characters` }
        data[f.name] = tags
        break
      }
      case 'ips': {
        const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null
        if (!list || list.some((x) => typeof x !== 'string')) return { error: `${f.name} must be a list of addresses` }
        const ips = (list as string[]).map((x) => x.trim()).filter(Boolean)
        if (ips.length > 32 || ips.some((x) => !IP_RE.test(x))) return { error: `${f.name}: IPv4/IPv6 addresses, optionally with /prefix` }
        data[f.name] = ips
        break
      }
      case 'mac': {
        if (empty) { data[f.name] = null; break }
        const m = typeof v === 'string' ? normMac(v) : ''
        if (!MAC_RE.test(m)) return { error: `${f.name} must look like aa:bb:cc:dd:ee:ff` }
        data[f.name] = m
        break
      }
      case 'ref':
        if (empty) { if (f.required) return { error: `${f.name} is required` }; data[f.name] = null; break }
        if (!Number.isInteger(v) || (v as number) < 1) return { error: `${f.name} must be an id` }
        data[f.name] = v
        break
      case 'json':
        if (empty) { data[f.name] = null; break }
        if (typeof v !== 'object' || Array.isArray(v)) return { error: `${f.name} must be an object` }
        if (JSON.stringify(v).length > 20_000) return { error: `${f.name} is too large` }
        data[f.name] = v
        break
    }
  }
  return { data }
}
