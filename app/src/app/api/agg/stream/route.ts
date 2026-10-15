import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { observeSseOpen, observeSseClose, observeSseRateLimit } from '@/lib/metrics'
import { snapshot, events, levelOf, type Entry, type Level } from '@/lib/collect/store'

// SSE поток метрик для AggProvider (EventSource('/api/agg/stream')).
// Источник — in-process store коллекторов (src/lib/collect, бывший aggregator):
//   event: init   — полный snapshot запрошенного level
//   event: change — { key, entry } на каждый put() коллектора
//   : heartbeat   — SSE-комментарий каждые 15s (keep-alive для nginx/Cloudflare)
//
// Auth: session-based (NextAuth). Rate limit: max 3 подключения на юзера.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_STREAMS_PER_USER = 3
const VALID = ['fast', 'normal', 'ipmi', 'slow', 'all']
const activeStreams = new Map<string, number>()

function inc(userId: string): number {
  const n = (activeStreams.get(userId) ?? 0) + 1
  activeStreams.set(userId, n)
  return n
}
function dec(userId: string): void {
  const n = (activeStreams.get(userId) ?? 1) - 1
  if (n <= 0) activeStreams.delete(userId)
  else activeStreams.set(userId, n)
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const userId = String(session.user.id ?? session.user.email ?? 'anon')
  const level = (req.nextUrl.searchParams.get('level') ?? 'all') as Level | 'all'
  if (!VALID.includes(level)) {
    return NextResponse.json({ error: `invalid level: ${level}` }, { status: 400 })
  }
  const count = inc(userId)
  if (count > MAX_STREAMS_PER_USER) {
    dec(userId)
    observeSseRateLimit(level)
    observeSseOpen(level, 'rejected')
    logger.warn({ audit: 'sse-rate-limit', userId, count }, 'sse rate limit tripped')
    return NextResponse.json({ error: 'too many streams' }, { status: 429 })
  }

  observeSseOpen(level, 'opened')
  logger.info({ audit: 'sse-open', userId, level, count }, 'sse stream opened')

  const enc = new TextEncoder()
  let cleanup: (() => void) | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        try { controller.enqueue(enc.encode(chunk)) } catch { /* поток уже закрыт */ }
      }
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

      send('init', { ts: new Date().toISOString(), level, entries: snapshot(level) })

      const onChange = (payload: { key: string; entry: Entry }) => {
        if (level !== 'all' && levelOf(payload.key) !== level) return
        send('change', payload)
      }
      events.on('change', onChange)
      const heartbeat = setInterval(() => write(`: heartbeat ${Date.now()}\n\n`), 15_000)

      let done = false
      cleanup = () => {
        if (done) return
        done = true
        clearInterval(heartbeat)
        events.off('change', onChange)
        dec(userId)
        observeSseClose(level)
        logger.info({ audit: 'sse-close', userId, level }, 'sse stream closed')
        try { controller.close() } catch { /* noop */ }
      }
      req.signal.addEventListener('abort', () => cleanup?.())
    },
    cancel() {
      cleanup?.()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
