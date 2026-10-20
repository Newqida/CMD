import { get } from '@/lib/collect/store'
import type { ProxmoxGuest } from '@/lib/proxmox'
import { loadInventory } from '@/lib/inventory'
import GuestGrid from './GuestGrid'
import HardwareRack from '@/components/infrastructure/HardwareRack'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'

// Server component. On top — the physical hardware diagram (HardwareRack: network → server → 2× SAS → shelf,
// live data from the normal.hardware collector), below — a compact grid of containers and VMs (GuestGrid),
// listed from the normal.guests collector, with network and address from the topology (inventory.json).

export const dynamic = 'force-dynamic'

export default async function InfrastructurePage() {
  const t = await getTranslations('pages')
  const guests = get<ProxmoxGuest[]>('normal.guests')?.data
  const topo = new Map(loadInventory().nodes.map(n => [n.vmid, n]))


  const rows = (Array.isArray(guests) ? guests : []).slice().sort((a, b) => a.vmid - b.vmid).map(vm => {
    const n = topo.get(vm.vmid)
    return {
      vmid:     vm.vmid,
      hostname: vm.name,
      type:     (vm.type === 'lxc' ? 'CT' : 'VM') as 'CT' | 'VM',
      status:   vm.status,
      vlan:     n?.vlan ?? null,
      ip:       n?.ip ?? null,
    }
  })

  return (
    <>
      <PageHeading english={t('infrastructure')} hint={t('hint.infrastructure')} guide="infrastructure" kanji="設備" />
      <div className="space-y-4">
        <HardwareRack />
        <GuestGrid rows={rows} />
      </div>
    </>
  )
}
