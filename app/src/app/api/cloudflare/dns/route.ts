import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { isConfigured, listDnsRecords, createDnsRecord, getZone } from '@/lib/cloudflare'
import { logger } from '@/lib/logger'

// GET  /api/cloudflare/dns — {configured, zone, records}. Admin-only.
// POST /api/cloudflare/dns — create a DNS record. Admin-only. Body: CreateDnsInput.
//
// DELETE of a single record — in the separate route [id]/route.ts.

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

async function requireAdmin(): Promise<boolean> {
  const session = await getServerSession(authOptions)
  return session?.user?.name === ADMIN_USERNAME
}

export async function GET() {
  if (!await requireAdmin()) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  if (!isConfigured()) {
    return NextResponse.json({
      configured: false,
      hint: 'Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID in .env then recreate cc-app.',
    })
  }
  const [zone, records] = await Promise.all([getZone(), listDnsRecords()])
  return NextResponse.json({ configured: true, zone, records })
}

export async function POST(req: NextRequest) {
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
    type: string; name: string; content: string
    ttl?: number; proxied?: boolean; comment?: string
  }
  if (!input.type || !input.name || !input.content) {
    return NextResponse.json({ error: 'type, name, content required' }, { status: 400 })
  }
  if (!['A', 'AAAA', 'CNAME', 'TXT', 'MX'].includes(input.type)) {
    return NextResponse.json({ error: 'type must be A / AAAA / CNAME / TXT / MX' }, { status: 400 })
  }
  const result = await createDnsRecord({
    type:    input.type as 'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX',
    name:    input.name,
    content: input.content,
    ttl:     input.ttl,
    proxied: input.proxied,
    comment: input.comment,
  })
  const session = await getServerSession(authOptions)
  const user = session?.user?.name ?? 'anonymous'
  if (!result.ok) {
    logger.warn({ audit: 'dns-create', user, type: input.type, name: input.name, error: result.error }, 'dns create failed')
    return NextResponse.json({ error: result.error }, { status: 400 })
  }
  logger.info({ audit: 'dns-create', user, type: input.type, name: input.name, id: result.record?.id }, 'dns record created')
  return NextResponse.json({ record: result.record })
}
