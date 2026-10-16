// Device templates for the hardware diagram (/infrastructure). A template describes HOW a model looks:
// how many bays and how they are laid out, which ports are on the front and rear. Which devices exist on the site
// and which template each uses — site.json → rack. A new model = a new file in src/devices/templates + a line here.
// There may be several devices of each kind: device in rack must be unique.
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

export interface BayLayout { count: number; cols: number; rows: number; first: number; orientation: 'horizontal' | 'vertical' }
interface Base { id: string; vendor: string; model: string; units: number; source: string; match?: string /* regular expression for the model name — for auto-discovery */ }
export interface ServerTemplate extends Base {
  kind: 'server'
  front: { usb: number; vga: boolean; lcd: boolean; optical: string | null; bays: BayLayout; fanModules: number }
  back: {
    slots: number[]; bmc: { label: string; name: string }; serial: boolean; vga: boolean; usb: number
    nics: { count: number; prefix: string; chip: string }; psus: { count: number; spec: string }
  }
}
export interface ShelfTemplate extends Base {
  kind: 'shelf'
  front: { bays: BayLayout }
  back: { fans: number; psus: number; ioModules: string[]; portsPerModule: number }
}
export interface SwitchTemplate extends Base {
  kind: 'switch'
  ports: { count: number; block: number; label: string; rows?: number /* port rows, default 2 */ }
  uplinks: { ports: number[]; label: string }
  sfp: number[]
}
export type DeviceTemplate = ServerTemplate | ShelfTemplate | SwitchTemplate

export const TEMPLATES: Record<string, DeviceTemplate> = Object.fromEntries(
  ([r610, d3710, procurve2626, server1u, shelf24, switch24, switch48, r630x8, r630x10, hapAx2] as unknown as DeviceTemplate[]).map((t) => [t.id, t]),
)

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
