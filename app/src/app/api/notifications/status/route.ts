import { NextResponse } from 'next/server'
import { loadInventory } from '@/lib/inventory'
import { requireRole } from '@/lib/auth'
import { endpoint } from '@/lib/collect/endpoints'

export const dynamic = 'force-dynamic'

// GET /api/notifications/status — only says whether credentials are set in the cc-app env.
// Does NOT return the credentials (boolean only). Does not check that the systemd timer
// on the Proxmox host works — that would need a separate SSH call.
export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error

  return NextResponse.json({
    tokenConfigured: !!process.env.TELEGRAM_BOT_TOKEN,
    chatIdConfigured: !!process.env.TELEGRAM_CHAT_ID,
    discordConfigured: !!process.env.DISCORD_WEBHOOK_URL,
    alertmanagerUrl: endpoint('alertmanager')?.url || process.env.ALERTMANAGER_URL || loadInventory().alertmanager.url,
  })
}
