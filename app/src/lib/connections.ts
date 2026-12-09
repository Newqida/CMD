// Where a site's data comes from. What used to be one set of variables in .env — one Proxmox, one Prometheus,
// one Loki for the whole installation — is a row per site here, so a second site can have its own.
//
// The address is stored openly; tokens and passwords go through lib/secretBox and never leave this module in
// readable form except to the code that actually connects. Nothing here returns a secret to a browser.

import { prisma } from './prisma'
import { openFields, sealFields, canSealSecrets, type SecretFields } from './secretBox'

export const CONNECTION_KINDS = ['proxmox', 'prometheus', 'loki', 'alertmanager'] as const
export type ConnectionKind = (typeof CONNECTION_KINDS)[number]

export function isConnectionKind(v: string): v is ConnectionKind {
  return (CONNECTION_KINDS as readonly string[]).includes(v)
}

/** What a browser may see: everything but the secret itself. */
export interface ConnectionRow {
  id: number
  siteId: number
  kind: ConnectionKind
  name: string
  url: string
  options: Record<string, unknown> | null
  enabled: boolean
  /** true when this connection has a secret stored, without saying anything about it */
  hasSecret: boolean
}

/** What the code that connects gets: the same, plus the opened secret fields. */
export interface ConnectionWithSecret extends ConnectionRow {
  secrets: SecretFields
}

const URL_MAX = 300
const NAME_MAX = 60
const OPTIONS_MAX_CHARS = 4000

/** Extra settings are a small object by design; anything bigger is a mistake or an attempt to fill the disk. */
function tooBig(options: Record<string, unknown> | null | undefined): boolean {
  return options != null && JSON.stringify(options).length > OPTIONS_MAX_CHARS
}

const row = (c: { id: number; siteId: number; kind: string; name: string; url: string; options: unknown; enabled: boolean; secret: string | null }): ConnectionRow => ({
  id: c.id, siteId: c.siteId, kind: c.kind as ConnectionKind, name: c.name, url: c.url,
  options: (c.options ?? null) as Record<string, unknown> | null,
  enabled: c.enabled, hasSecret: Boolean(c.secret),
})

export async function listConnections(siteId?: number): Promise<ConnectionRow[]> {
  const rows = await prisma.connection.findMany({
    where: siteId === undefined ? {} : { siteId },
    orderBy: [{ siteId: 'asc' }, { kind: 'asc' }, { name: 'asc' }],
  })
  return rows.map(row)
}

/** One connection with its secret opened — for the code that actually connects. */
export async function connectionById(id: number): Promise<ConnectionWithSecret | null> {
  const c = await prisma.connection.findUnique({ where: { id } })
  return c ? { ...row(c), secrets: openFields(c.secret) } : null
}

export async function createConnection(input: {
  siteId: number; kind: string; name: string; url: string
  options?: Record<string, unknown> | null; secrets?: SecretFields
}): Promise<ConnectionRow | { error: string }> {
  if (!isConnectionKind(input.kind)) return { error: 'unknown kind' }
  const name = input.name.trim().slice(0, NAME_MAX) || input.kind
  const url = input.url.trim().slice(0, URL_MAX)
  if (!/^https?:\/\//.test(url)) return { error: 'url must start with http:// or https://' }
  if (!(await prisma.site.findUnique({ where: { id: input.siteId }, select: { id: true } }))) return { error: 'no such site' }
  if (tooBig(input.options)) return { error: 'options are too large' }
  const hasSecrets = Object.values(input.secrets ?? {}).some((v) => v !== '')
  if (hasSecrets && !canSealSecrets()) return { error: 'no key to store secrets with: set CMD_SECRET_KEY' }
  const c = await prisma.connection.create({
    data: {
      siteId: input.siteId, kind: input.kind, name, url,
      options: (input.options ?? undefined) as never,
      secret: sealFields(input.secrets ?? {}),
    },
  })
  return row(c)
}

export async function updateConnection(id: number, patch: {
  name?: string; url?: string; enabled?: boolean
  options?: Record<string, unknown> | null
  /** given — replaces the stored secret; an empty object clears it; omitted — leaves it alone */
  secrets?: SecretFields
}): Promise<boolean | { error: string }> {
  const data: Record<string, unknown> = {}
  if (patch.name !== undefined) data.name = patch.name.trim().slice(0, NAME_MAX)
  if (patch.url !== undefined) {
    const url = patch.url.trim().slice(0, URL_MAX)
    if (!/^https?:\/\//.test(url)) return { error: 'url must start with http:// or https://' }
    data.url = url
  }
  if (patch.enabled !== undefined) data.enabled = patch.enabled
  if (patch.options !== undefined) {
    if (tooBig(patch.options)) return { error: 'options are too large' }
    data.options = patch.options ?? undefined
  }
  if (patch.secrets !== undefined) {
    const hasSecrets = Object.values(patch.secrets).some((v) => v !== '')
    if (hasSecrets && !canSealSecrets()) return { error: 'no key to store secrets with: set CMD_SECRET_KEY' }
    data.secret = sealFields(patch.secrets)
  }
  if (Object.keys(data).length === 0) return false
  const r = await prisma.connection.updateMany({ where: { id }, data })
  return r.count > 0
}

export async function deleteConnection(id: number): Promise<boolean> {
  const r = await prisma.connection.deleteMany({ where: { id } })
  return r.count > 0
}
