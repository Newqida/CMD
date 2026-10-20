import { NextRequest, NextResponse } from 'next/server'
import { readFile } from 'fs/promises'
import path from 'path'
import { requireReader } from '@/lib/auth'

// GET ?id=<template id>&side=front|rear — a reference picture of the model from the site's own data/visio-ref
// (pictures the owner put there, e.g. from vendor stencils; not part of CMD). 404 when there is none.
export const dynamic = 'force-dynamic'

const DIR = process.env.TEMPLATE_REF_DIR ?? '/data/visio-ref'
const ID_RE = /^[a-z0-9][a-z0-9.-]{0,79}$/

export async function GET(req: NextRequest) {
  const denied = await requireReader()
  if (denied) return denied
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const side = req.nextUrl.searchParams.get('side')
  if (!ID_RE.test(id) || (side !== 'front' && side !== 'rear')) return NextResponse.json({ error: 'bad id or side' }, { status: 400 })
  try {
    const png = await readFile(path.join(DIR, `${id}__${side}.png`))
    return new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' } })
  } catch {
    return NextResponse.json({ error: 'no reference' }, { status: 404 })
  }
}
