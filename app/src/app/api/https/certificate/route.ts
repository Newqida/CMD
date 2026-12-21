import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { accessOf } from '@/lib/access'
import { logger } from '@/lib/logger'
import { checkOwnCert, MAX_PEM_BYTES, removeOwnCert, saveOwnCert, webTlsStatus } from '@/lib/webTls'

// The certificate a site brings from elsewhere: a registrar, a company's own PKI. It belongs to the whole hub, so
// an admin limited to some of its sites does not touch it.
export const dynamic = 'force-dynamic'

async function hubAdmin() {
  const { session, error } = await requireRole('admin')
  if (error) return { error }
  const access = await accessOf(session.user?.id ?? '')
  if (!access.unrestricted) return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  return { by: session.user?.name ?? '?' }
}

export async function GET() {
  const { error } = await hubAdmin()
  return error ?? NextResponse.json(await webTlsStatus())
}

export async function POST(req: Request) {
  const { error, by } = await hubAdmin()
  if (error) return error
  // a private key does not travel in the clear, not even once
  if (req.headers.get('x-forwarded-proto') !== 'https') return NextResponse.json({ problem: 'needs-https' }, { status: 400 })
  const body = (await req.json().catch(() => ({}))) as { certificate?: unknown; key?: unknown; name?: unknown }
  const [certificate, key, name] = [body.certificate, body.key, body.name].map((v) => (typeof v === 'string' ? v : ''))
  if (certificate.length > MAX_PEM_BYTES || key.length > MAX_PEM_BYTES) return NextResponse.json({ problem: 'no-certificate' }, { status: 413 })
  // one file with both in it is common, whichever field it was put into
  const checked = checkOwnCert(certificate, key || certificate, name)
  if ('problem' in checked) return NextResponse.json(checked, { status: 400 })
  try {
    await saveOwnCert(checked)
  } catch (e) {
    logger.error({ audit: 'web-tls', err: (e as Error).message }, 'the uploaded certificate could not be stored')
    return NextResponse.json({ problem: 'not-stored' }, { status: 500 })
  }
  logger.info({ audit: 'web-tls', by, names: checked.names, until: checked.info.notAfter }, 'site certificate uploaded')
  return NextResponse.json({ ...(await webTlsStatus()), incomplete: checked.incomplete }, { status: 201 })
}

export async function DELETE() {
  const { error, by } = await hubAdmin()
  if (error) return error
  await removeOwnCert()
  logger.info({ audit: 'web-tls', by }, 'uploaded site certificate removed')
  return NextResponse.json(await webTlsStatus())
}
