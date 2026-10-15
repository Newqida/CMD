import { spawn } from 'child_process'
import { getServerSession } from 'next-auth/next'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function POST() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.name) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (session.user.name !== process.env.ADMIN_USERNAME) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder()
      const proc = spawn('/app/scripts/backup.sh', [], {
        env: process.env,
        timeout: 120_000,
      })

      proc.stdout.on('data', (chunk: Buffer) => controller.enqueue(enc.encode(chunk.toString())))
      proc.stderr.on('data', (chunk: Buffer) => controller.enqueue(enc.encode(chunk.toString())))
      proc.on('close', (code) => {
        controller.enqueue(enc.encode(`\n[exit: ${code ?? '?'}]`))
        controller.close()
      })
      proc.on('error', (err) => {
        controller.enqueue(enc.encode(`\n[error: ${err.message}]`))
        controller.close()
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
