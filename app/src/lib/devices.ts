// Шаблоны устройств для схемы железа (/infrastructure). Шаблон описывает, КАК выглядит модель:
// сколько отсеков и как они лежат, какие порты спереди и сзади. Какие устройства стоят на площадке
// и какой шаблон у каждого — site.json → rack. Новая модель = новый файл в src/devices/templates + строка здесь.
// Устройств каждого вида может быть несколько: device в rack должен быть уникальным.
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
interface Base { id: string; vendor: string; model: string; units: number; source: string; match?: string /* регулярное выражение по названию модели — для автообнаружения */ }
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
  ports: { count: number; block: number; label: string; rows?: number /* рядов портов, по умолчанию 2 */ }
  uplinks: { ports: number[]; label: string }
  sfp: number[]
}
export type DeviceTemplate = ServerTemplate | ShelfTemplate | SwitchTemplate

export const TEMPLATES: Record<string, DeviceTemplate> = Object.fromEntries(
  ([r610, d3710, procurve2626, server1u, shelf24, switch24, switch48, r630x8, r630x10, hapAx2] as unknown as DeviceTemplate[]).map((t) => [t.id, t]),
)

/** Запись site.json → rack: какое устройство площадки рисовать каким шаблоном. */
export interface RackEntry {
  device: string                  // id из site.json → devices (для подписи) или произвольный
  template: string                // id шаблона
  title?: string                  // подпись над корпусом; по умолчанию «vendor model»
  /** сервер: платы в слотах; sasPorts > 0 — внешний SAS HBA, от него рисуются кабели к полке */
  cards?: { slot: number; name: string; sasPorts?: number }[]
  /** сервер: USB сзади, подключённые к другим устройствам (port — номер заднего порта, с 1) */
  usbLinks?: { port: number; to: string; note?: string; module?: string /* в какой I/O-модуль полки воткнут (по умолчанию первый) */ }[]
  /** сервер: как называется системный RAID-контроллер и уровень, например «PERC H730 · RAID 1» — подпись роли системных дисков */
  raid?: string
  /** полка: имя пула ZFS, чьё состояние показывать */
  pool?: string
  /** откуда брать метрики этого устройства в Prometheus */
  metrics?: {
    instance?: string    // сервер: метка instance у node_exporter (по умолчанию host.prometheusInstance)
    ipmiJob?: string     // сервер: job ipmi_exporter (по умолчанию "ipmi")
    ipmiInstance?: string // сервер: метка instance у ipmi_exporter — нужна, если серверов несколько в одном job
    enclosure?: string   // сервер/полка: метка enclosure у homelab_enclosure_*
    nics?: string[]      // сервер: сетевые интерфейсы в порядке портов на задней панели
    sysDisk?: string     // сервер: блочное устройство системного RAID (I/O отсеков бэкплейна общий)
    switch?: string      // свитч: значение метки switch у homelab_switch_* (SNMP_NAME в /etc/default/sw-textfile)
  }
  /** полка: device сервера, к HBA которого она подключена (по умолчанию — первый сервер с внешним SAS) */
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

/** Все записи rack заданного вида с их шаблонами. */
export function rackOfKind<K extends DeviceTemplate['kind']>(rack: RackEntry[] | undefined, kind: K):
  { entry: RackEntry; tpl: Extract<DeviceTemplate, { kind: K }>; title: string }[] {
  const out: { entry: RackEntry; tpl: Extract<DeviceTemplate, { kind: K }>; title: string }[] = []
  for (const entry of rack ?? []) {
    const tpl = TEMPLATES[entry.template]
    if (tpl && tpl.kind === kind) out.push({ entry, tpl: tpl as Extract<DeviceTemplate, { kind: K }>, title: entry.title ?? `${tpl.vendor} ${tpl.model}` })
  }
  return out
}
