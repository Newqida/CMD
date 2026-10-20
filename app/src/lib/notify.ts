// Sends a short message to Telegram and/or Discord straight from cc-app (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID,
// DISCORD_WEBHOOK_URL in .env). Used by CMD's own alert rules; Alertmanager alerts keep going through the host timer.
import { logger } from '@/lib/logger'

export const CHANNELS = ['telegram', 'discord'] as const
export type Channel = (typeof CHANNELS)[number]

const TIMEOUT_MS = 10_000

export function channelReady(c: Channel): boolean {
  return c === 'telegram' ? !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) : !!process.env.DISCORD_WEBHOOK_URL
}

async function send(c: Channel, text: string): Promise<void> {
  if (c === 'telegram') {
    const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ chat_id: process.env.TELEGRAM_CHAT_ID ?? '', text }).toString(), signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!r.ok) throw new Error(`telegram HTTP ${r.status}`)
  } else {
    const r = await fetch(process.env.DISCORD_WEBHOOK_URL ?? '', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }) /* rule text must not ping @everyone */, signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!r.ok) throw new Error(`discord HTTP ${r.status}`)
  }
}

export async function notify(channels: Channel[], text: string): Promise<void> {
  await Promise.all(channels.filter(channelReady).map(c => send(c, text).catch(e => logger.warn({ channel: c, err: (e as Error).message }, 'notification failed'))))
}
