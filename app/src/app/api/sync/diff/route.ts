import { NextRequest, NextResponse } from 'next/server'
import { readFile } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'

// /api/sync/diff?host=X&from=<ts>&to=<ts> — diff двух snapshots для одного host.
//
// Возвращает added/removed/changed для нескольких структурированных полей:
//   - services.systemdEnabled       (added/removed списки имён)
//   - docker.containers             (added/removed по name)
//   - proxmox.vms                   (added/removed по vmid, changed: status transition)
//   - network.interfaces            (added/removed по name)
//   - storage.zfsPools              (added/removed по name, changed: health)
//   - host.*                        (scalar changes: kernel, cpu.model)
//
// Не включаем: capturedAt (уходит всегда), uptimeSec (тривиально растёт),
// loadavg / memory (шумные без диапазонной логики — это метрики Prometheus).
//
// Query:
//   host = required
//   from = ISO timestamp OR 'previous' (взять предыдущий сохранённый)
//   to   = ISO timestamp OR 'latest'   (default) — latest snapshot

export const dynamic = 'force-dynamic'

const SNAPSHOTS_DIR = process.env.SNAPSHOTS_DIR ?? '/backups/snapshots'

function sanitizeHostname(h: string): string | null {
  if (!h || h.length > 64) return null
  if (!/^[a-zA-Z0-9._-]+$/.test(h)) return null
  return h
}

function sanitizeTs(ts: string): string | null {
  if (!ts || ts.length > 40) return null
  // Разрешаем цифры + T + Z + timezone offset `+`/`-` + `:` + `.` (миллисекунды).
  // Раньше не было `+` — timestamps с TZ offset типа `2026-07-09T22:20:54+02:00`
  // отклонялись с 400. Теперь ловит и `Z`-суффикс, и `+HH:MM`/`-HH:MM`.
  if (!/^[0-9TZ:.+\-]+$/.test(ts)) return null
  return ts
}

function tsToFileName(iso: string): string {
  return iso.replace(/:/g, '-') + '.json'
}

interface Snapshot {
  capturedAt: string
  host?:     { hostname?: string; kernel?: string; os?: { id?: string; version?: string }; cpu?: { model?: string; cores?: number } }
  services?: { systemdEnabled?: string[] }
  docker?:   { containers?: Array<{ name: string; image: string; status: string }> }
  proxmox?:  { vms?: Array<{ vmid: number; type: string; status: string; name: string }> }
  network?:  { interfaces?: Array<{ name: string; mac?: string; mtu?: number }> }
  storage?:  { zfsPools?: Array<{ name: string; health: string }> }
}

async function loadSnapshot(hostname: string, kind: 'latest' | 'ts' | 'previous', ts?: string): Promise<Snapshot | null> {
  if (kind === 'latest') {
    const p = join(SNAPSHOTS_DIR, `${hostname}.json`)
    if (!existsSync(p)) return null
    return JSON.parse(await readFile(p, 'utf-8'))
  }
  const dir = join(SNAPSHOTS_DIR, 'history', hostname)
  if (!existsSync(dir)) return null
  const { readdir } = await import('fs/promises')
  const files = (await readdir(dir)).filter(f => f.endsWith('.json')).sort()
  if (files.length === 0) return null

  if (kind === 'previous') {
    // Возвращаем предпоследний файл (before latest). Если только 1 — нет
    // «предыдущего», return null.
    if (files.length < 2) return null
    const file = files[files.length - 2]
    return JSON.parse(await readFile(join(dir, file), 'utf-8'))
  }

  if (kind === 'ts' && ts) {
    const target = tsToFileName(ts)
    if (!files.includes(target)) return null
    return JSON.parse(await readFile(join(dir, target), 'utf-8'))
  }
  return null
}

// Diff helper: два массива → {added, removed}
function diffArrays<T>(from: T[], to: T[], keyFn: (x: T) => string): {
  added: T[]
  removed: T[]
} {
  const fromKeys = new Set(from.map(keyFn))
  const toKeys   = new Set(to.map(keyFn))
  return {
    added:   to.filter(x => !fromKeys.has(keyFn(x))),
    removed: from.filter(x => !toKeys.has(keyFn(x))),
  }
}

// Diff по key + сравнение поля (например status): возвращает элементы у которых
// key совпадает в обоих snapshot'ах, но поле изменилось.
function changedByField<T>(
  from: T[], to: T[],
  keyFn: (x: T) => string,
  fieldFn: (x: T) => string,
): Array<{ key: string; from: string; to: string; item: T }> {
  const fromMap = new Map(from.map(x => [keyFn(x), x]))
  const result: Array<{ key: string; from: string; to: string; item: T }> = []
  for (const t of to) {
    const key = keyFn(t)
    const f = fromMap.get(key)
    if (!f) continue
    const ff = fieldFn(f)
    const tt = fieldFn(t)
    if (ff !== tt) result.push({ key, from: ff, to: tt, item: t })
  }
  return result
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const rawHost = url.searchParams.get('host')
  const rawFrom = url.searchParams.get('from') ?? 'previous'
  const rawTo   = url.searchParams.get('to')   ?? 'latest'

  const host = rawHost ? sanitizeHostname(rawHost) : null
  if (!host) return NextResponse.json({ error: 'invalid or missing host' }, { status: 400 })

  const fromKind = rawFrom === 'previous' ? 'previous' as const
                 : rawFrom === 'latest'   ? 'latest'   as const
                 : 'ts' as const
  const toKind   = rawTo === 'latest'     ? 'latest'   as const
                 : rawTo === 'previous'   ? 'previous' as const
                 : 'ts' as const

  const fromTs = fromKind === 'ts' ? sanitizeTs(rawFrom) : undefined
  const toTs   = toKind === 'ts'   ? sanitizeTs(rawTo)   : undefined
  if (fromKind === 'ts' && !fromTs) return NextResponse.json({ error: 'invalid from timestamp' }, { status: 400 })
  if (toKind === 'ts' && !toTs)     return NextResponse.json({ error: 'invalid to timestamp' }, { status: 400 })

  const [from, to] = await Promise.all([
    loadSnapshot(host, fromKind, fromTs ?? undefined),
    loadSnapshot(host, toKind, toTs ?? undefined),
  ])

  if (!from) return NextResponse.json({ error: `no snapshot for from=${rawFrom}` }, { status: 404 })
  if (!to)   return NextResponse.json({ error: `no snapshot for to=${rawTo}` },   { status: 404 })

  const fromServices  = from.services?.systemdEnabled ?? []
  const toServices    = to.services?.systemdEnabled   ?? []
  const fromDocker    = from.docker?.containers ?? []
  const toDocker      = to.docker?.containers   ?? []
  const fromVms       = from.proxmox?.vms ?? []
  const toVms         = to.proxmox?.vms   ?? []
  const fromIf        = from.network?.interfaces ?? []
  const toIf          = to.network?.interfaces   ?? []
  const fromPools     = from.storage?.zfsPools ?? []
  const toPools       = to.storage?.zfsPools   ?? []

  const serviceDiff = diffArrays(fromServices, toServices, x => x)
  const dockerDiff  = diffArrays(fromDocker, toDocker, x => x.name)
  const vmsDiff     = diffArrays(fromVms, toVms, x => String(x.vmid))
  const vmsChanged  = changedByField(fromVms, toVms, x => String(x.vmid), x => x.status)
  const ifDiff      = diffArrays(fromIf, toIf, x => x.name)
  const poolsDiff   = diffArrays(fromPools, toPools, x => x.name)
  const poolsHealth = changedByField(fromPools, toPools, x => x.name, x => x.health)

  // Scalar host fields
  const hostChanges: Array<{ field: string; from: string; to: string }> = []
  const push = (field: string, f?: string, t?: string) => {
    if (f && t && f !== t) hostChanges.push({ field, from: f, to: t })
  }
  push('kernel',     from.host?.kernel, to.host?.kernel)
  push('cpu.model',  from.host?.cpu?.model, to.host?.cpu?.model)
  push('os.id',      from.host?.os?.id, to.host?.os?.id)
  push('os.version', from.host?.os?.version, to.host?.os?.version)

  const totalChanges =
    serviceDiff.added.length + serviceDiff.removed.length +
    dockerDiff.added.length  + dockerDiff.removed.length +
    vmsDiff.added.length     + vmsDiff.removed.length    + vmsChanged.length +
    ifDiff.added.length      + ifDiff.removed.length +
    poolsDiff.added.length   + poolsDiff.removed.length  + poolsHealth.length +
    hostChanges.length

  return NextResponse.json({
    host,
    from:      { capturedAt: from.capturedAt, kind: fromKind, ts: fromTs ?? null },
    to:        { capturedAt: to.capturedAt,   kind: toKind,   ts: toTs   ?? null },
    totalChanges,
    services: serviceDiff,
    docker:   dockerDiff,
    vms:      { ...vmsDiff, changed: vmsChanged },
    network:  ifDiff,
    zfsPools: { ...poolsDiff, healthChanged: poolsHealth },
    host_:    { changed: hostChanges },
  })
}
