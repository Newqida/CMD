import { requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { devicesCsv } from '@/lib/registry/csv'

// GET /api/registry/export — every device as CSV (viewer): place, model, serial, interfaces with MAC/IP.
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  const devices = await prisma.device.findMany({
    orderBy: { name: 'asc' },
    include: { location: { select: { name: true } }, rack: { select: { name: true } }, interfaces: { select: { name: true, mac: true, ips: true } } },
  })
  return new Response(devicesCsv(devices), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="cmd-devices.csv"', 'Cache-Control': 'no-store' },
  })
}
