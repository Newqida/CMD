import { NextRequest, NextResponse } from 'next/server'
import fs from 'node:fs/promises'
import path from 'node:path'
import { requireReader } from '@/lib/auth'

// Serves a picture the editor uploaded for a panel part. Ids are hex, so nothing can walk out of the folder.
export const dynamic = 'force-dynamic'

const DIR = path.join(process.env.DEVICE_TEMPLATES_DIR || '/data/templates', 'img')

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const error = await requireReader()
  if (error) return error
  const { id } = await params
  if (!/^[a-f0-9]{8,40}$/.test(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  try {
    const buf = await fs.readFile(path.join(DIR, `${id}.png`))
    return new NextResponse(new Uint8Array(buf), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' },
    })
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}
