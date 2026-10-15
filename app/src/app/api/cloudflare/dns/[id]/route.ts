import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { deleteDnsRecord, updateDnsRecord, isConfigured } from '@/lib/cloudflare'
import { logger } from '@/lib/logger'

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

async function requireAdmin(): Promise<boolean> {
  const session = await getServerSession(authOptions)
  return session?.user?.name === ADMIN_USERNAME
}

// PATCH  /api/cloudflare/dns/[id] — admin-only. Partial update.
// DELETE /api/cloudflare/dns/[id] — admin-only. id — Cloudflare record ID
// (not the human-readable name!), taken from the GET listDnsRecords response.

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  if (!await requireAdmin()) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  if (!isConfigured()) {
    return NextResponse.json({ error: 'not_configured' }, { status: 500 })
  }
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid JSON' }, { status: 400 })
  }
  const input = body as {
    type?: string; name?: string; content?: string
    ttl?: number; proxied?: boolean; comment?: string
  }
  if (input.type && !['A', 'AAAA', 'CNAME', 'TXT', 'MX'].includes(input.type)) {
    return NextResponse.json({ error: 'type must be A / AAAA / CNAME / TXT / MX' }, { status: 400 })
  }
  const result = await updateDnsRecord(params.id, {
    type:    input.type as 'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX' | undefined,
    name:    input.name,
    content: input.content,
    ttl:     input.ttl,
    proxied: input.proxied,
    comment: input.comment,
  })
  const session = await getServerSession(authOptions)
  const user = session?.user?.name ?? 'anonymous'
  if (!result.ok) {
    logger.warn({ audit: 'dns-update', user, id: params.id, error: result.error }, 'dns update failed')
    return NextResponse.json({ error: result.error }, { status: 400 })
  }
  logger.info({ audit: 'dns-update', user, id: params.id, changes: input }, 'dns record updated')
  return NextResponse.json({ record: result.record })
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  const user = session?.user?.name
  if (user !== ADMIN_USERNAME) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  if (!isConfigured()) {
    return NextResponse.json({ error: 'not_configured' }, { status: 500 })
  }
  const result = await deleteDnsRecord(params.id)
  if (!result.ok) {
    logger.warn({ audit: 'dns-delete', user, id: params.id, error: result.error }, 'dns delete failed')
    return NextResponse.json({ error: result.error }, { status: 400 })
  }
  logger.warn({ audit: 'dns-delete', user, id: params.id }, 'dns record deleted')
  return NextResponse.json({ ok: true })
}
