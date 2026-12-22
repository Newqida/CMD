// Device templates for the hardware diagram (/infrastructure). A template describes HOW a model looks:
// how many bays and how they are laid out, which ports are on the front and rear. Which devices exist on the site
// and which template each uses — site.json → rack. A new model = a new file in src/devices/templates + a line here.
// There may be several devices of each kind: device in rack must be unique.
import { cleanLayout, type FaceLayout } from '@/lib/face/types'
import r610 from '@/devices/templates/dell-poweredge-r610.json'
import d3710 from '@/devices/templates/hpe-d3710.json'
import procurve2626 from '@/devices/templates/hp-procurve-2626.json'
import server1u from '@/devices/templates/generic-server-1u.json'
import shelf24 from '@/devices/templates/generic-shelf-24.json'
import switch24 from '@/devices/templates/generic-switch-24.json'
import switch48 from '@/devices/templates/generic-switch-48.json'
import r630x8 from '@/devices/templates/dell-poweredge-r630-8sff.json'
import r630x10 from '@/devices/templates/dell-poweredge-r630-10sff.json'
import hapAx2 from '@/devices/templates/mikrotik-hap-ax2.json'
import miniPc from '@/devices/templates/generic-mini-pc-quarter.json'
import laptop from '@/devices/templates/generic-laptop-quarter.json'
import { CATALOG } from '@/devices/catalog'

export interface BayLayout { count: number; cols: number; rows: number; first: number; orientation: 'horizontal' | 'vertical' }
interface Base {
  id: string; vendor: string; model: string; units: number; source: string
  match?: string /* regular expression for the model name — for auto-discovery */
  /** share of the rack's width the device takes (0.25 — a mini-PC or laptop, four of them side by side in one
   *  unit; 0.5 — half). Absent — the full 19-inch width */
  width?: number
  /** the panels drawn element by element (lib/face); without it the standard layout is built from the counts */
  layout?: FaceLayout
}
export interface ServerTemplate extends Base {
  kind: 'server'
  front: { usb: number; vga: boolean; lcd: boolean; optical: string | null; bays: BayLayout; fanModules: number }
  back: {
    slots: number[]; bmc: { label: string; name: string }; serial: boolean; vga: boolean; usb: number
    nics: { count: number; prefix: string; chip: string }
    /** place — 'sides': one supply at each end; 'stack': stacked on the right; default side by side on the right */
    psus: { count: number; spec: string; place?: 'sides' | 'stack' }
  }
}
export interface ShelfTemplate extends Base {
  kind: 'shelf'
  front: { bays: BayLayout }
  back: { fans: number; psus: number; ioModules: string[]; portsPerModule: number; stacked?: boolean /* modules one above the other, supplies stacked on the right */ }
}
interface PortPanel {
  ports: { count: number; block: number; label: string; rows?: number /* port rows, default 2 */ }
  uplinks: { ports: number[]; label: string }
  sfp: number[]
  poe?: number[]            // ports that give PoE
  console?: 'rj45' | 'serial' | 'usb'
  desktop?: boolean         // a desktop box, not rack-mounted (stands next to the rack)
  /** the back: power inlets (1 or 2; psuModules — hot-plug supplies), management and console ports there */
  rear?: { power?: number; psuModules?: boolean; mgmt?: boolean; console?: boolean }
}
export interface SwitchTemplate extends Base, PortPanel { kind: 'switch' }
/** a patch panel: nothing electronic, every port has two ends — the front one and the one at the back */
export interface PatchTemplate extends Base, PortPanel { kind: 'patch' }
/** router / gateway / ONT: a switch-like port panel; `wan` — the WAN port numbers, `wanLabel` — e.g. "GPON", "Coax" */
export interface RouterTemplate extends Base, PortPanel { kind: 'router'; wan: number[]; wanLabel?: string }
/** floor-standing server: drawn standing next to the rack; `units` is its height when converted to rack mount (0 — none) */
export interface TowerTemplate extends Base {
  kind: 'tower'
  front: { bays: BayLayout; optical: boolean; usb: number }
  back: { nics: { count: number; prefix: string }; psus: { count: number }; slots: number; bmc?: string }
}
/** blade enclosure: server slots in front, power, fans and interconnect bays at the back */
export interface BladeTemplate extends Base {
  kind: 'blade'
  front: { slots: { count: number; cols: number; rows: number }; psus: number }
  back: { fans: number; ioBays: number; managers: number }
}
export type DeviceTemplate = ServerTemplate | ShelfTemplate | SwitchTemplate | RouterTemplate | PatchTemplate | TowerTemplate | BladeTemplate

// Built-in templates plus the site's own (data/templates/*.json, lib/siteTemplates.ts) — registered at run time on
// the server and, through /api/inventory, in the browser, so a new template needs no rebuild.
export const TEMPLATES: Record<string, DeviceTemplate> = Object.fromEntries(
  ([r610, d3710, procurve2626, server1u, shelf24, switch24, switch48, r630x8, r630x10, hapAx2, miniPc, laptop, ...CATALOG] as unknown as DeviceTemplate[]).map((t) => [t.id, t]),
)

const KINDS = new Set(['server', 'shelf', 'switch', 'router', 'patch', 'tower', 'blade'])
/** A minimal shape check of a site template: id, kind, vendor, model, units, and the kind's own required block. */
export function isTemplate(x: unknown): x is DeviceTemplate {
  if (!x || typeof x !== 'object') return false
  const t = x as Record<string, unknown>
  if (typeof t.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(t.id) || !KINDS.has(String(t.kind))) return false
  if (typeof t.vendor !== 'string' || typeof t.model !== 'string' || typeof t.units !== 'number') return false
  return t.kind === 'switch' || t.kind === 'router' || t.kind === 'patch' ? !!t.ports && !!t.uplinks : !!t.front && !!t.back
}

/** the built-in templates as shipped, so a site copy can be dropped again */
export const BUILTIN: Readonly<Record<string, DeviceTemplate>> = { ...TEMPLATES }

/** Adds (or replaces) site templates in TEMPLATES; returns the ids taken. A drawn layout is cleaned first. */
export function registerTemplates(list: unknown[]): string[] {
  const ok = list.filter(isTemplate)
  for (const t of ok) TEMPLATES[t.id] = { ...t, layout: cleanLayout((t as { layout?: unknown }).layout) }
  return ok.map(t => t.id)
}

/** ids last taken from the site, so one that is gone can be put back the way it shipped */
let fromSite: string[] = []

/** The site's templates as they are NOW: registers them and gives back a model the site no longer overrides —
 *  the built-in drawing returns, or the model disappears if it only ever existed as a site file.
 *  The browser calls it after the editor saves or resets a template; without it the page keeps the old drawing. */
export function syncSiteTemplates(list: unknown[]): void {
  const taken = registerTemplates(list)
  for (const id of fromSite) {
    if (taken.includes(id)) continue
    if (BUILTIN[id]) TEMPLATES[id] = BUILTIN[id]; else delete TEMPLATES[id]
  }
  fromSite = taken
}

/** A site.json → rack entry: which site device to draw with which template. */
export interface RackEntry {
  device: string                  // id from site.json → devices (for the caption) or any id
  template: string                // template id
  title?: string                  // caption above the chassis; default "vendor model"
  /** server: cards in slots; sasPorts > 0 — an external SAS HBA, cables to the shelf start from it */
  cards?: { slot: number; name: string; sasPorts?: number }[]
  /** server: rear USB ports connected to other devices (port — rear port number, from 1) */
  usbLinks?: { port: number; to: string; note?: string; module?: string /* which shelf I/O module it is plugged into (default the first) */ }[]
  /** server: the system RAID controller name and level, e.g. "PERC H730 · RAID 1" — the role caption of the system disks */
  raid?: string
  /** shelf: the ZFS pool whose state to show */
  pool?: string
  /** server: fan control from CMD is set up (cc-host-cmd on the host + the host-shutdown key) — only then the Dashboard shows the buttons */
  fanControl?: boolean
  /** where to take this device's metrics from in Prometheus */
  metrics?: {
    instance?: string    // server: node_exporter instance label (default host.prometheusInstance)
    ipmiJob?: string     // server: ipmi_exporter job (default "ipmi")
    ipmiInstance?: string // server: ipmi_exporter instance label — needed when several servers share one job
    enclosure?: string   // server/shelf: the enclosure label of cmd_hw_enclosure_*
    nics?: string[]      // server: network interfaces in rear-panel port order
    sysDisk?: string     // server: the block device of the system RAID (I/O shared by the backplane bays)
    switch?: string      // switch: the switch label of cmd_switch_* (SNMP_NAME in /etc/default/sw-textfile)
  }
  /** shelf: device of the server whose HBA it is attached to (default — the first server with external SAS) */
  attachedTo?: string
}

export function rackTemplate<K extends DeviceTemplate['kind']>(rack: RackEntry[] | undefined, kind: K):
  { entry: RackEntry; tpl: Extract<DeviceTemplate, { kind: K }>; title: string } | null {
  for (const entry of rack ?? []) {
    const tpl = TEMPLATES[entry.template]
    if (tpl && tpl.kind === kind) {
      return { entry, tpl: tpl as Extract<DeviceTemplate, { kind: K }>, title: entry.title ?? `${tpl.vendor} ${tpl.model}` }
    }
  }
  return null
}

/** All rack entries of a given kind with their templates. */
export function rackOfKind<K extends DeviceTemplate['kind']>(rack: RackEntry[] | undefined, kind: K):
  { entry: RackEntry; tpl: Extract<DeviceTemplate, { kind: K }>; title: string }[] {
  const out: { entry: RackEntry; tpl: Extract<DeviceTemplate, { kind: K }>; title: string }[] = []
  for (const entry of rack ?? []) {
    const tpl = TEMPLATES[entry.template]
    if (tpl && tpl.kind === kind) out.push({ entry, tpl: tpl as Extract<DeviceTemplate, { kind: K }>, title: entry.title ?? `${tpl.vendor} ${tpl.model}` })
  }
  return out
}

/** The bundled or site template drawing this model, by the template's own `match` (a regular expression for
 *  the model name) — how a server that reports "PowerEdge R630" gets its drawing without anyone picking it. */
export function templateForModel(model: string | null | undefined): string | null {
  return templatesForModel(model)[0] ?? null
}

/** Every template whose `match` takes this model. More than one means the model comes in versions (an R630
 *  with 8 or with 10 bays) that the firmware does not tell apart: a person has to say which one it is. */
export function templatesForModel(model: string | null | undefined): string[] {
  if (!model) return []
  return Object.entries(TEMPLATES).filter(([, t]) => {
    if (!t.match) return false
    try { return new RegExp(t.match, 'i').test(model) } catch { return false }   // a bad pattern matches nothing
  }).map(([id]) => id)
}

/** how many of the four quarter-width places in a rack unit a template takes (4 — the full width) */
export function quartersOf(templateId: string | null | undefined): number {
  const tpl = templateId ? TEMPLATES[templateId] : undefined
  const w = tpl?.width
  if (w && w > 0 && w < 1) return Math.max(1, Math.min(4, Math.round(w * 4)))
  // a desktop box (a home router, a five-port switch) stands on a shelf and takes only what it is wide
  if (tpl && 'desktop' in tpl && tpl.desktop) {
    const mm = tpl.layout?.widthMm ?? (tpl.layout?.aspect ? tpl.layout.aspect * 44 : 440)
    return Math.max(1, Math.min(4, Math.ceil((mm - 10) / 110)))
  }
  return 4
}

/** The ports of a model as Inventory names them, with the kind of each: `port1`, `port2` …; a patch panel has the same
 *  number again at the back — `rear1`, `rear2` … */
export function portsOf(tpl: DeviceTemplate | undefined): { name: string; kind: 'ethernet' | 'sfp' }[] {
  if (!tpl || !(tpl.kind === 'switch' || tpl.kind === 'router' || tpl.kind === 'patch')) return []
  const sfp = new Set(tpl.sfp)
  const front = [...Array.from({ length: tpl.ports.count }, (_, i) => i + 1), ...tpl.sfp.filter((n) => n > tpl.ports.count)]
    .map((n) => ({ n, kind: sfp.has(n) ? 'sfp' as const : 'ethernet' as const }))
  return [...front.map((p) => ({ name: `port${p.n}`, kind: p.kind })), ...(tpl.kind === 'patch' ? front.map((p) => ({ name: `rear${p.n}`, kind: p.kind })) : [])]
}

