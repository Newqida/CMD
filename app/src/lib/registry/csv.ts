// Devices of the registry as CSV (export) — RFC 4180 quoting, and a leading ' on cells that a spreadsheet
// would run as a formula (=, +, -, @), so an exported name cannot turn into a formula on open.

const COLUMNS = ['slug', 'name', 'role', 'status', 'manufacturer', 'model', 'serial', 'assetTag', 'location', 'rack', 'positionU', 'face', 'monitored', 'tags', 'interfaces', 'notes'] as const

function cell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export interface CsvDevice {
  slug: string; name: string; role: string; status: string; manufacturer: string | null; model: string | null
  serial: string | null; assetTag: string | null; positionU: number | null; face: string | null; monitored: boolean
  tags: string[]; notes: string | null
  location: { name: string } | null; rack: { name: string } | null
  interfaces: { name: string; mac: string | null; ips: string[] }[]
}

export function devicesCsv(devices: CsvDevice[]): string {
  const lines = [COLUMNS.join(',')]
  for (const d of devices) {
    const ifaces = d.interfaces.map((i) => [i.name, i.mac, i.ips.join(' ')].filter(Boolean).join(' ')).join('; ')
    const row: Record<(typeof COLUMNS)[number], unknown> = {
      slug: d.slug, name: d.name, role: d.role, status: d.status, manufacturer: d.manufacturer, model: d.model, serial: d.serial,
      assetTag: d.assetTag, location: d.location?.name, rack: d.rack?.name, positionU: d.positionU, face: d.face,
      monitored: d.monitored, tags: d.tags.join(' '), interfaces: ifaces, notes: d.notes,
    }
    lines.push(COLUMNS.map((c) => cell(row[c])).join(','))
  }
  return lines.join('\r\n') + '\r\n'
}
