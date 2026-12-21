import { get } from '@/lib/collect/store'
import type { ProxmoxGuest } from '@/lib/proxmox'
import { loadInventory } from '@/lib/inventory'
import GuestGrid from './GuestGrid'
import HardwareRack from '@/components/infrastructure/HardwareRack'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { listServerSites } from '@/lib/agentServers'
import InfraPlaces from '@/components/infrastructure/InfraPlaces'
import FleetGuests from '@/components/infrastructure/FleetGuests'
import { fleetGuests } from '@/lib/fleetGuests'
import { accessOf, canSeeSite } from '@/lib/access'

// Server component. On top — the physical hardware diagram (HardwareRack: network → server → 2× SAS → shelf,
// live data from the normal.hardware collector), below — a compact grid of containers and VMs (GuestGrid),
// listed from the normal.guests collector, with network and address from the topology (inventory.json).
// Once servers report through agents (the same test as the map's), the top is every place instead: its racks
// front and rear, and the machines standing there; below, the CTs and VMs of all those servers (FleetGuests).

export const dynamic = 'force-dynamic'

export default async function InfrastructurePage() {
  const t = await getTranslations('pages')
  const guests = get<ProxmoxGuest[]>('normal.guests')?.data
  const topo = new Map(loadInventory().nodes.map(n => [n.vmid, n]))
  const session = await getServerSession(authOptions)
  const sites = await listServerSites().catch(() => [])
  const agents = sites.reduce((n, st) => n + st.locations.reduce((k, l) => k + l.servers.length, 0), 0)

  const access = agents > 0 && session?.user?.id ? await accessOf(session.user.id) : null
  const fleet = access ? await fleetGuests((siteId) => canSeeSite(access, siteId)).catch(() => []) : []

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
        {agents > 0 ? <InfraPlaces canEdit={Boolean(session?.user?.role && session.user.role !== 'viewer')} /> : <HardwareRack />}
        {/* this installation's own Proxmox, when it has one; then the servers' */}
        {(rows.length > 0 || fleet.length === 0) && <GuestGrid rows={rows} />}
        {fleet.length > 0 && <FleetGuests initial={fleet} />}
      </div>
    </>
  )
}
