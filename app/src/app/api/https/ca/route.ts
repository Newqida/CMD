import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { caFile } from '@/lib/webTls'

// GET /api/https/ca — the hub's own authority, for a trust store. Anybody who signs in needs it, not only admins:
// each person's computer has to trust the hub. No secret in it.
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  const pem = await caFile()
  if (!pem) return NextResponse.json({ error: 'this hub has no certificate of its own' }, { status: 404 })
  return new Response(pem, {
    headers: {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="cmd-hub.crt"',
      'Cache-Control': 'no-store',
    },
  })
}
