import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'

// Script run journal (table script_runs): a row when a run starts, closed with the exit code from the
// runner's last line `[exit: N]`. A closed page (stream cancelled) marks the run as cancelled.

const KEEP = 500

export async function startRun(kind: 'script' | 'ansible', name: string, username: string): Promise<number | null> {
  try {
    const row = await prisma.scriptRun.create({ data: { kind, name, username } })
    // keep the journal bounded: drop the oldest rows beyond KEEP
    const old = await prisma.scriptRun.findMany({ orderBy: { id: 'desc' }, skip: KEEP, select: { id: true } })
    if (old.length) await prisma.scriptRun.deleteMany({ where: { id: { in: old.map(o => o.id) } } })
    return row.id
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'script run journal: start failed')
    return null
  }
}

export async function finishRun(id: number | null, exitCode: number | null, cancelled: boolean): Promise<void> {
  if (id === null) return
  try {
    await prisma.scriptRun.update({ where: { id }, data: { endedAt: new Date(), exitCode, cancelled } })
  } catch (e) {
    logger.warn({ err: (e as Error).message }, 'script run journal: finish failed')
  }
}

export const exitCodeOf = (text: string): number | null => {
  const m = /\[exit: (-?\d+)\]\s*$/.exec(text)
  return m ? Number(m[1]) : null
}

// Passes the runner's output through unchanged and records the end of the run in the journal.
export function journaled(body: ReadableStream<Uint8Array>, runId: number | null): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  let tail = ''
  return new ReadableStream<Uint8Array>({
    async pull(ctl) {
      try {
        const { done, value } = await reader.read()
        if (done) { ctl.close(); await finishRun(runId, exitCodeOf(tail), false); return }
        tail = (tail + decoder.decode(value, { stream: true })).slice(-200)
        ctl.enqueue(value)
      } catch (e) {
        await finishRun(runId, null, true)
        ctl.error(e)
      }
    },
    async cancel() {
      await finishRun(runId, null, true)
      await reader.cancel().catch(() => {})
    },
  })
}
