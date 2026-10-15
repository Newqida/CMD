import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { collectSiteStatus } from '@/lib/siteStatus'

export const dynamic = 'force-dynamic'

// Страница «Площадка»: что подключено, какие модули дают данные, что на схеме, что осталось заполнить.
export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  return NextResponse.json(await collectSiteStatus())
}
