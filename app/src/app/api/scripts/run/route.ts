import { exec } from 'child_process'
import { writeFileSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'

// Выполняет bash на CMD — только admin (до 2026-10-11 проверки роли не было).
export async function POST(req: Request) {
  const { error } = await requireRole('admin')
  if (error) return error
  const { scriptId } = await req.json()
  if (!scriptId || typeof scriptId !== 'number') {
    return NextResponse.json({ error: 'Invalid scriptId' }, { status: 400 })
  }

  const script = await prisma.script.findUnique({ where: { id: scriptId } })
  if (!script) return NextResponse.json({ error: 'Script not found' }, { status: 404 })

  const tmpFile = join(tmpdir(), `cc-script-${Date.now()}-${scriptId}.sh`)

  try {
    writeFileSync(tmpFile, script.content, { mode: 0o700 })
  } catch {
    return NextResponse.json({ error: 'Failed to write script' }, { status: 500 })
  }

  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder()
      const proc = exec(`bash "${tmpFile}"`, { timeout: 60000, maxBuffer: 10 * 1024 * 1024 })

      proc.stdout?.on('data', (chunk: string) => {
        controller.enqueue(enc.encode(chunk))
      })
      proc.stderr?.on('data', (chunk: string) => {
        controller.enqueue(enc.encode(chunk))
      })
      proc.on('close', (code: number | null) => {
        controller.enqueue(enc.encode(`\n[exit: ${code ?? '?'}]`))
        controller.close()
        try { unlinkSync(tmpFile) } catch {}
      })
      proc.on('error', (err: Error) => {
        controller.enqueue(enc.encode(`\n[error: ${err.message}]`))
        controller.close()
        try { unlinkSync(tmpFile) } catch {}
      })
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-cache',
    },
  })
}
