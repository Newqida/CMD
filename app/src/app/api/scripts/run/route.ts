import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { runnerJob } from '@/lib/runner'
import { startRun, finishRun, journaled } from '@/lib/scriptRuns'
import { moduleOff } from '@/lib/moduleGuard'

// Runs a saved bash script — admin only. It runs in cc-runner, not here: the script sees none of the
// app's secrets. Output streams to the browser as text; closing the page stops the script.
export async function POST(req: Request) {
  const off = moduleOff('scripts')
  if (off) return off
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { scriptId } = (await req.json().catch(() => ({}))) as { scriptId?: unknown }
  if (!scriptId || typeof scriptId !== 'number') {
    return NextResponse.json({ error: 'Invalid scriptId' }, { status: 400 })
  }

  const script = await prisma.script.findUnique({ where: { id: scriptId } })
  if (!script) return NextResponse.json({ error: 'Script not found' }, { status: 404 })

  const runId = await startRun('script', script.title, session.user?.name ?? '?')
  const res = await runnerJob({ kind: 'script', content: script.content }, req.signal)
  if (!res.ok || !res.body) {
    await finishRun(runId, null, false)
    return NextResponse.json({ error: await res.text() }, { status: 502 })
  }
  return new Response(journaled(res.body, runId), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-cache' },
  })
}
