import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { collectSiteStatus } from '@/lib/siteStatus'

export const dynamic = 'force-dynamic'

// The Site page: what is connected, which modules have data, what is on the diagram, what is left to fill in.
export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  return NextResponse.json(await collectSiteStatus())
}
