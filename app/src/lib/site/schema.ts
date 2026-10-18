// Site description sections editable in the UI, and their validation. The file has no server dependencies —
// both the editor forms and the API use it. A new section: add the name to SECTIONS and a branch in validateSection.

export const SECTIONS = ['modules', 'services', 'devices', 'rack', 'customTiles', 'electricity', 'gateway', 'stack', 'portNames'] as const
export type Section = (typeof SECTIONS)[number]
export const isSection = (x: unknown): x is Section => typeof x === 'string' && (SECTIONS as readonly string[]).includes(x)

export const DEVICE_KINDS = ['router', 'ap', 'switch', 'bmc', 'server', 'gateway', 'pc', 'other'] as const
export const BACKEND_KINDS = ['guest', 'host', 'static'] as const

export interface Ctx { modules: readonly string[]; templates: readonly string[] }
type Result = { value: unknown } | { error: string }

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '')
const int = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN)
const SLUG = /^[a-z0-9][a-z0-9_-]{0,39}$/i
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i
const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i
const SSH_HOST = /^([a-z_][a-z0-9_-]*@)?[a-z0-9][a-z0-9._-]*$/i
const port = (x: unknown) => { const n = int(x); return Number.isInteger(n) && n > 0 && n < 65536 ? n : null }
const vmid = (x: unknown) => { const n = int(x); return Number.isInteger(n) && n >= 0 && n < 1_000_000 ? n : null }

export function validateSection(section: Section, value: unknown, ctx: Ctx): Result {
  switch (section) {
    case 'modules': {
      if (!isObj(value)) return { error: 'modules: object expected' }
      const out: Record<string, boolean> = {}
      for (const [k, v] of Object.entries(value)) {
        if (!ctx.modules.includes(k)) return { error: `modules: unknown module "${k}"` }
        if (typeof v !== 'boolean') return { error: `modules.${k}: true or false expected` }
        out[k] = v
      }
      return { value: out }
    }
    case 'services': {
      if (!Array.isArray(value)) return { error: 'services: list expected' }
      const seen = new Set<string>()
      const out = []
      for (const [i, raw] of Array.from(value.entries())) {
        if (!isObj(raw)) return { error: `services[${i}]: object expected` }
        const domain = str(raw.domain).toLowerCase()
        if (!HOST.test(domain)) return { error: `services[${i}]: "${domain}" is not a domain name` }
        if (seen.has(domain)) return { error: `services: "${domain}" is listed twice` }
        seen.add(domain)
        const b = isObj(raw.backend) ? raw.backend : {}
        let backend: Record<string, unknown>
        if (b.kind === 'guest') {
          const v = vmid(b.vmid), p = port(b.port)
          if (v === null || v === 0) return { error: `${domain}: guest id (vmid) is required` }
          if (p === null) return { error: `${domain}: port must be 1…65535` }
          backend = { kind: 'guest', vmid: v, port: p }
        } else if (b.kind === 'host') {
          const p = port(b.port)
          if (p === null) return { error: `${domain}: port must be 1…65535` }
          backend = { kind: 'host', port: p }
        } else if (b.kind === 'static') backend = { kind: 'static' }
        else return { error: `${domain}: backend kind must be guest, host or static` }
        out.push({ ...raw, domain, title: str(raw.title) || domain, backend })
      }
      return { value: out }
    }
    case 'devices': {
      if (!Array.isArray(value)) return { error: 'devices: list expected' }
      const seen = new Set<string>()
      const out = []
      for (const [i, raw] of Array.from(value.entries())) {
        if (!isObj(raw)) return { error: `devices[${i}]: object expected` }
        const id = str(raw.id)
        if (!SLUG.test(id)) return { error: `devices[${i}]: id "${id}" — letters, digits, - and _ only` }
        if (seen.has(id)) return { error: `devices: id "${id}" is used twice` }
        seen.add(id)
        if (!(DEVICE_KINDS as readonly string[]).includes(str(raw.kind))) return { error: `devices.${id}: unknown kind "${str(raw.kind)}"` }
        const macs = Array.isArray(raw.macs) ? raw.macs.map(str).filter(Boolean).map((m) => m.toLowerCase()) : []
        const bad = macs.find((m) => !MAC.test(m))
        if (bad) return { error: `devices.${id}: "${bad}" is not a MAC address` }
        const dev: Record<string, unknown> = { ...raw, id, kind: str(raw.kind), name: str(raw.name) || id }
        if (str(raw.ip)) dev.ip = str(raw.ip); else delete dev.ip
        if (macs.length) dev.macs = macs; else delete dev.macs
        out.push(dev)
      }
      return { value: out }
    }
    case 'rack': {
      if (!Array.isArray(value)) return { error: 'rack: list expected' }
      const seen = new Set<string>()
      const out = []
      for (const [i, raw] of Array.from(value.entries())) {
        if (!isObj(raw)) return { error: `rack[${i}]: object expected` }
        const device = str(raw.device)
        if (!SLUG.test(device)) return { error: `rack[${i}]: device "${device}" — letters, digits, - and _ only` }
        if (seen.has(device)) return { error: `rack: device "${device}" is used twice` }
        seen.add(device)
        const template = str(raw.template)
        if (!ctx.templates.includes(template)) return { error: `rack.${device}: template "${template}" not found` }
        const entry: Record<string, unknown> = { ...raw, device, template }
        if (raw.fanControl === true) entry.fanControl = true; else delete entry.fanControl
        for (const k of ['title', 'attachedTo', 'pool', 'raid']) { if (str(raw[k])) entry[k] = str(raw[k]); else delete entry[k] }
        if (raw.metrics !== undefined) {
          if (!isObj(raw.metrics)) return { error: `rack.${device}.metrics: object expected` }
          const m: Record<string, unknown> = {}
          for (const [k, v] of Object.entries(raw.metrics)) {
            if (Array.isArray(v)) { const a = v.map(str).filter(Boolean); if (a.length) m[k] = a }
            else if (str(v)) m[k] = str(v)
          }
          if (Object.keys(m).length) entry.metrics = m; else delete entry.metrics
        }
        out.push(entry)
      }
      for (const e of out) if (e.attachedTo && !seen.has(e.attachedTo as string)) return { error: `rack.${e.device}: attachedTo "${e.attachedTo}" is not in the list` }
      return { value: out }
    }
    case 'customTiles': {
      if (!Array.isArray(value)) return { error: 'customTiles: list expected' }
      if (value.length > 24) return { error: 'customTiles: at most 24 tiles' }
      const out = []
      for (const [i, raw] of Array.from(value.entries())) {
        if (!isObj(raw)) return { error: `customTiles[${i}]: object expected` }
        const title = str(raw.title), query = str(raw.query)
        if (!title) return { error: `customTiles[${i}]: title is required` }
        if (!query || query.length > 500) return { error: `${title}: query is required (up to 500 characters)` }
        const tile: Record<string, unknown> = { title: title.slice(0, 60), query, unit: str(raw.unit).slice(0, 12) }
        for (const k of ['warn', 'bad', 'decimals']) {
          if (raw[k] === '' || raw[k] === undefined || raw[k] === null) continue
          const n = int(raw[k])
          if (!Number.isFinite(n)) return { error: `${title}: ${k} must be a number` }
          tile[k] = n
        }
        out.push(tile)
      }
      return { value: out }
    }
    case 'electricity': {
      if (!isObj(value)) return { error: 'electricity: object expected' }
      const out: Record<string, unknown> = {}
      if (value.price !== undefined && value.price !== '' && value.price !== null) {
        const n = typeof value.price === 'number' ? value.price : Number(String(value.price).replace(',', '.'))
        if (!Number.isFinite(n) || n < 0 || n > 100) return { error: 'electricity.price: a number 0..100 per kWh expected' }
        if (n > 0) out.price = n
      }
      const cur = str(value.currency).slice(0, 8)
      if (cur) out.currency = cur
      return { value: out }
    }
    case 'gateway': {
      if (!isObj(value)) return { error: 'gateway: object expected' }
      const v = vmid(value.vmid ?? 0)
      if (v === null) return { error: 'gateway.vmid: number expected' }
      if (value.ips !== undefined && (!Array.isArray(value.ips) || value.ips.some((x) => typeof x !== 'string'))) return { error: 'gateway.ips: list of addresses expected' }
      if (value.zones !== undefined && !Array.isArray(value.zones)) return { error: 'gateway.zones: list expected' }
      // user@host for ssh — never starting with "-" (it would be read as an ssh option, e.g. -oProxyCommand=…)
      const sshHost = str(value.sshHost)
      if (sshHost && !SSH_HOST.test(sshHost)) return { error: 'gateway.sshHost: user@host expected (letters, digits, . - _)' }
      return { value: { ...value, vmid: v, sshHost } }
    }
    case 'stack': {
      if (!isObj(value)) return { error: 'stack: object expected' }
      const out: Record<string, number> = {}
      for (const [k, v] of Object.entries(value)) {
        const n = vmid(v)
        if (n === null) return { error: `stack.${k}: guest id (number) expected` }
        if (n > 0) out[k] = n
      }
      return { value: out }
    }
    case 'portNames': {
      if (!isObj(value)) return { error: 'portNames: object expected' }
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(value)) {
        if (port(k) === null) return { error: `portNames: "${k}" is not a port number` }
        if (!str(v)) return { error: `portNames.${k}: name is empty` }
        out[String(port(k))] = str(v)
      }
      return { value: out }
    }
  }
}
