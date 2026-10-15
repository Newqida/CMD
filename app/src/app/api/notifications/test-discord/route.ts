import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// POST /api/notifications/test-discord — sends a test message to Discord directly from cc-app.
// Uses DISCORD_WEBHOOK_URL from the cc-app env. A channel parallel to Telegram
// (see /api/notifications/test).
export async function POST() {
  const { session, error } = await requireRole('admin')
  if (error) return error

  const webhook = process.env.DISCORD_WEBHOOK_URL
  if (!webhook) {
    return NextResponse.json(
      {
        error: 'DISCORD_WEBHOOK_URL env not set in cc-app',
        hint: 'Set it in /opt/command-center/.env and recreate cc-app',
      },
      { status: 400 },
    )
  }

  const who = session.user.name ?? session.user.id
  const content = `✅ **Test notification** from CMD\nSent by: \`${who}\`\nAt: ${new Date().toISOString()}`

  try {
    const r = await fetch(webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content }),
    })
    if (!r.ok) {
      const body = await r.text().catch(() => '')
      return NextResponse.json(
        { error: 'Discord webhook returned error', status: r.status, body: body.slice(0, 500) },
        { status: 502 },
      )
    }
    // Discord returns 204 No Content on success
    return NextResponse.json({ ok: true, status: r.status })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}
