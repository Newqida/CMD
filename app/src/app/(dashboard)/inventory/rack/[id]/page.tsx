import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { getServerSession } from 'next-auth'
import { ArrowLeft } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { authOptions } from '@/lib/auth'
import RackElevation from '@/components/registry/RackElevation'

export const dynamic = 'force-dynamic'

// /inventory/rack/<id> — the rack by U, front and rear, each device drawn from its template; next to it the
// platform with tower machines of the same location. Editors move devices by dragging (RackElevation).
export default async function RackPage(props: { params: Promise<{ id: string }> }) {
  const t = await getTranslations('registry')
  const id = Number((await props.params).id)
  if (!Number.isSafeInteger(id)) notFound()
  const rack = await prisma.rack.findUnique({ where: { id }, include: { location: true } })
  if (!rack) notFound()
  const role = (await getServerSession(authOptions))?.user?.role ?? 'viewer'
  const select = { id: true, name: true, role: true, templateId: true, positionU: true, rackSlot: true, face: true, rackId: true } as const
  const devices = await prisma.device.findMany({
    where: { OR: [{ rackId: id }, { rackId: null, locationId: rack.locationId, status: { not: 'decommissioned' } }] },
    select, orderBy: { name: 'asc' },
  })

  return (
    <div className="space-y-4">
      <Link href="/inventory" className="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-text-primary"><ArrowLeft size={14} /> {t('backToList')}</Link>
      <header>
        <h1 className="text-lg font-semibold text-text-primary">{rack.name}</h1>
        <p className="text-xs text-text-muted">{rack.location.name} · {rack.heightU}U</p>
      </header>
      {/* on a phone the rack keeps its proportions and scrolls sideways instead of widening the page */}
      <div className="overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0">
        <RackElevation rack={{ id: rack.id, name: rack.name, heightU: rack.heightU }} devices={devices} canEdit={role !== 'viewer'} />
      </div>
    </div>
  )
}
