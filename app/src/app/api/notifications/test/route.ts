import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// POST /api/notifications/test — sends a test message to Telegram directly from cc-app.
// Uses TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID from the cc-app env. Independent of
// notify.sh (which runs on the Proxmox host). Lets you check the credentials work
// without running the timer.
export async function POST() {
  const { session, error } = await requireRole('admin')
  if (error) return error

  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID

  if (!token || !chatId) {
    return NextResponse.json(
      {
        error: 'TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID env not set in cc-app',
        hint: 'Set them in /opt/command-center/.env and recreate cc-app',
      },
      { status: 400 },
    )
  }

  const who = session.user.name ?? session.user.id
  const text = `✅ *Test notification* from CMD\nSent by: \`${who}\`\nAt: ${new Date().toISOString()}`

  const url = `https://api.telegram.org/bot${token}/sendMessage`
  const params = new URLSearchParams({
    chat_id: chatId,
    parse_mode: 'Markdown',
    text,
  })

  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    const body = await r.json()
    if (!r.ok || !body.ok) {
      return NextResponse.json(
        { error: 'Telegram API returned error', telegram: body },
        { status: 502 },
      )
    }
    return NextResponse.json({ ok: true, message_id: body.result.message_id })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    )
  }
}
