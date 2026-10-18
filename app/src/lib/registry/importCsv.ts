// CSV import into the registry (phase I5): the same columns as the export (lib/registry/csv.ts). A row updates the
// device with that slug or creates it; location and rack are taken by name and created when missing (a rack needs
// a location). Every row goes through the normal validation and the journal ("import:csv"). Interfaces are not read.
import { prisma } from '@/lib/prisma'
import { parseFields } from './fields'
import { createRecord, updateRecord, RegistryError } from './store'

const MAX_ROWS = 5000

/** RFC 4180 parser: quoted cells, doubled quotes, CRLF or LF; a leading ' (formula guard of the export) is dropped */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((c) => c !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some((c) => c !== '')) rows.push(row) }
  return rows.map((r) => r.map((c) => (/^'[=+\-@\t\r]/.test(c) ? c.slice(1) : c)))
}

export async function importCsv(text: string, actor: string): Promise<{ created: number; updated: number; errors: string[] }> {
  const rows = parseCsv(text)
  if (rows.length < 2) throw new RegistryError('the CSV needs a header row and at least one device', 400)
  if (rows.length - 1 > MAX_ROWS) throw new RegistryError(`at most ${MAX_ROWS} rows`, 400)
  const head = rows[0].map((h) => h.trim())
  if (!head.includes('slug') || !head.includes('name')) throw new RegistryError('the header needs at least slug and name', 400)
  const who = `import:csv (${actor})`
  let created = 0, updated = 0
  const errors: string[] = []
  const locIds = new Map((await prisma.location.findMany()).map((l) => [l.name, l.id]))
  const rackIds = new Map((await prisma.rack.findMany()).map((r) => [`${r.locationId}/${r.name}`, r.id]))

  for (let n = 0; n < rows.length - 1; n++) {
    const r = rows[n + 1]
    const v = (k: string) => { const i = head.indexOf(k); return i < 0 ? undefined : (r[i] ?? '').trim() }
    try {
      let locationId: number | null | undefined
      const loc = v('location')
      if (loc) {
        if (!locIds.has(loc)) locIds.set(loc, (await createRecord('location', { name: loc, slug: `${loc.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'loc'}-${Date.now() % 100000}`, kind: 'other' }, who)).id)
        locationId = locIds.get(loc)
      }
      let rackId: number | null | undefined
      const rack = v('rack')
      if (rack) {
        if (!locationId) throw new Error('a rack needs a location')
        const key = `${locationId}/${rack}`
        if (!rackIds.has(key)) rackIds.set(key, (await createRecord('rack', { name: rack, locationId, heightU: 42 }, who)).id)
        rackId = rackIds.get(key)
      }
      const body: Record<string, unknown> = {}
      for (const k of ['slug', 'name', 'role', 'status', 'manufacturer', 'model', 'serial', 'assetTag', 'face', 'notes']) {
        const x = v(k); if (x !== undefined && (x !== '' || k !== 'face')) body[k] = x
      }
      const pos = v('positionU'); if (pos) body.positionU = Number(pos)
      const mon = v('monitored'); if (mon) body.monitored = /^(true|yes|1)$/i.test(mon)
      const tags = v('tags'); if (tags !== undefined) body.tags = tags.split(/[\s,]+/).filter(Boolean)
      if (locationId !== undefined) body.locationId = locationId
      if (rackId !== undefined) body.rackId = rackId
      const existing = await prisma.device.findUnique({ where: { slug: String(body.slug) } })
      const parsed = parseFields('device', body, !!existing)
      if (!parsed.data) throw new Error(parsed.error)
      if (existing) { await updateRecord('device', existing.id, parsed.data, who); updated++ }
      else { await createRecord('device', parsed.data, who); created++ }
    } catch (e) {
      errors.push(`row ${n + 2}: ${(e as Error).message}`)
      if (errors.length >= 50) break
    }
  }
  return { created, updated, errors }
}
