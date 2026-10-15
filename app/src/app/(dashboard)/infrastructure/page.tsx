import { prisma } from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions, hasRole } from '@/lib/auth'
import { getAllVMs } from '@/lib/proxmox'
import { loadInventory } from '@/lib/inventory'
import GuestGrid from './GuestGrid'
import HardwareRack from '@/components/infrastructure/HardwareRack'
import ManualDevices from '@/components/infrastructure/ManualDevices'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'

// Server component. On top — the physical hardware diagram (HardwareRack: network → server → 2× SAS → shelf,
// live data from the normal.hardware collector), below — a compact grid of containers and VMs (GuestGrid),
// for which we fetch the list from Proxmox + Prisma.

export const dynamic = 'force-dynamic'

export default async function InfrastructurePage() {
  const t = await getTranslations('pages')
  const node = process.env.PROXMOX_NODE ?? loadInventory().host.name
  const [proxmoxVMs, dbNodes, manual] = await Promise.all([
    getAllVMs(node),
    prisma.node.findMany({ orderBy: { vmid: 'asc' } }),
    prisma.manualDevice.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }).catch(() => []),
  ])

  const role = (await getServerSession(authOptions))?.user?.role
  const canEdit = !!role && hasRole(role, 'editor')

  const rows = proxmoxVMs.map(vm => {
    const dbNode = dbNodes.find(n => n.vmid === vm.vmid)
    return {
      vmid:     vm.vmid,
      hostname: vm.name,
      type:     (vm.type === 'lxc' ? 'CT' : 'VM') as 'CT' | 'VM',
      status:   vm.status,
      vlan:     dbNode?.vlan ?? null,
      ip:       dbNode?.ip ?? null,
      cpu:      dbNode?.cpu ?? null,
      ram:      dbNode?.ram ?? null,
      os:       dbNode?.os ?? null,
      tags:     dbNode?.tags ?? [],
    }
  })

  return (
    <>
      <PageHeading english={t('infrastructure')} hint={t('hint.infrastructure')} kanji="設備" />
      <div className="space-y-4">
        <HardwareRack />
        <ManualDevices canEdit={canEdit} rows={manual.map(({ id, name, kind, model, location, ip, mac, serial, notes }) => ({ id, name, kind, model, location, ip, mac, serial, notes }))} />
        <GuestGrid rows={rows} />
      </div>
    </>
  )
}
