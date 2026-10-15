import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions, requireRole } from '@/lib/auth'
import { createSilence, deleteSilence } from '@/lib/alertmanager'

// POST /api/alerts/silence — create a silence.
// DELETE /api/alerts/silence?id=xxx — remove it.
// Auth required. Without the check any WAN visitor could change alerts.

export const dynamic = 'force-dynamic'

interface CreateBody {
  matchers:  Array<{ name: string; value: string; isRegex?: boolean; isEqual?: boolean }>
  duration:  string           // '1h' | '4h' | '1d' | '1w' — human-friendly
  comment:   string
}

const DURATION_MS: Record<string, number> = {
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  let body: CreateBody
  try {
    body = await req.json() as CreateBody
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const ms = DURATION_MS[body.duration]
  if (!ms) return NextResponse.json({ error: 'Bad duration' }, { status: 400 })
  if (!Array.isArray(body.matchers) || body.matchers.length === 0) {
    return NextResponse.json({ error: 'Matchers required' }, { status: 400 })
  }
  const now = new Date()
  const endsAt = new Date(now.getTime() + ms)

  try {
    const { silenceID } = await createSilence({
      matchers: body.matchers.map(m => ({
        name:    m.name,
        value:   m.value,
        isRegex: m.isRegex ?? false,
        isEqual: m.isEqual ?? true,
      })),
      startsAt:  now.toISOString(),
      endsAt:    endsAt.toISOString(),
      createdBy: session.user?.name ?? 'cmd',
      comment:   body.comment || `silenced from CMD by ${session.user?.name ?? 'cmd'}`,
    })
    return NextResponse.json({ silenceID })
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 502 })
  }
}

export async function DELETE(req: Request) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  const url = new URL(req.url)
  const id = url.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  try {
    await deleteSilence(id)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 502 })
  }
}
