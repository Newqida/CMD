import { NextResponse } from 'next/server'
import { loadInventory } from '@/lib/inventory'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// GET /api/notifications/status — просто говорит есть ли креды в env cc-app.
// НЕ вернёт сами креды (только boolean). Не проверяет что systemd timer
// на Proxmox host работает — для этого нужен отдельный SSH туда.
export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error

  return NextResponse.json({
    tokenConfigured: !!process.env.TELEGRAM_BOT_TOKEN,
    chatIdConfigured: !!process.env.TELEGRAM_CHAT_ID,
    discordConfigured: !!process.env.DISCORD_WEBHOOK_URL,
    alertmanagerUrl: process.env.ALERTMANAGER_URL || loadInventory().alertmanager.url,
  })
}
