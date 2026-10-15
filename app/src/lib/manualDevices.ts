// Проверка полей оборудования, добавленного вручную (общая для создания и правки).
export const DEVICE_KINDS = ['server', 'storage', 'switch', 'router', 'ap', 'ups', 'pdu', 'other'] as const
export type DeviceKind = (typeof DEVICE_KINDS)[number]

const TEXT = ['model', 'location', 'ip', 'mac', 'serial', 'notes'] as const
const LIMIT: Record<string, number> = { name: 80, model: 120, location: 120, ip: 64, mac: 32, serial: 80, notes: 1000 }

export function parseDevice(body: Record<string, unknown>): { data?: Record<string, string | null>; error?: string } {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) return { error: 'name is required' }
  if (name.length > LIMIT.name) return { error: 'name is too long' }
  const kind = DEVICE_KINDS.includes(body.kind as DeviceKind) ? (body.kind as string) : 'other'
  const data: Record<string, string | null> = { name, kind }
  for (const k of TEXT) {
    const v = typeof body[k] === 'string' ? (body[k] as string).trim() : ''
    if (v.length > LIMIT[k]) return { error: `${k} is too long` }
    data[k] = v || null
  }
  return { data }
}
