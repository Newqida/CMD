import { get } from '@/lib/collect/store'
import { hasCredentials } from '@/lib/proxmox'
import { redirect } from 'next/navigation'
import type { ProxmoxGuest } from '@/lib/proxmox'
import DashSection from '@/components/dashboard/DashSection'
import CustomTiles from '@/components/dashboard/CustomTiles'
import ModuleTiles from '@/components/dashboard/ModuleTiles'
import DiskTempChart from '@/components/dashboard/DiskTempChart'
import { DashRangeProvider, RangePicker } from '@/components/dashboard/RangeContext'
import { loadInventory, moduleOn, gatewayInstance, type ModuleName } from '@/lib/inventory'
import GuestsTable from '@/components/dashboard/GuestsTable'
import KpiCards from '@/components/dashboard/KpiCards'
import NodeCard from '@/components/dashboard/NodeCard'
import DashGreeting from '@/components/dashboard/DashGreeting'
import OverviewStatus from '@/components/dashboard/OverviewStatus'
import { ServerProvider, ServerPicker } from '@/components/dashboard/ServerContext'
import TemperatureCard from '@/components/dashboard/TemperatureCard'
import FansCard from '@/components/dashboard/FansCard'
import PowerCard from '@/components/dashboard/PowerCard'
import StorageSection from '@/components/dashboard/StorageSection'
import SectionHeader from '@/components/dashboard/SectionHeader'
import DisksCard from '@/components/dashboard/DisksCard'
import AvailabilityCard from '@/components/dashboard/AvailabilityCard'
import GatewayCard from '@/components/dashboard/GatewayCard'
import GatewayOverview from '@/components/dashboard/GatewayOverview'
import { getTranslations } from 'next-intl/server'

export const dynamic = 'force-dynamic'

// The dashboard of the machine this CMD runs on, when it has a virtualisation platform of its own: the node,
// its guests, its sensors, its disks, its gateway. The map on the first screen links here through the card of
// that machine, the same way it links to a server that reports through an agent.
export default async function PlatformDashboard() {
  // nothing to show without a platform: the map is the whole story there
  if (!hasCredentials()) redirect('/')

  // guest counts from the normal.guests collector (no own Proxmox call per page view)
  const g = get<ProxmoxGuest[]>('normal.guests')?.data
  const vms = Array.isArray(g) ? g : []

  const t = await getTranslations('dashboard.sections')
  const tUi = await getTranslations('ui')
  // site modules (site.json): a disabled module — its block is not shown
  const site = loadInventory()
  const on = (m: ModuleName) => moduleOn(m, site)
  const running = vms.filter(v => v.status === 'running').length
  const stopped = vms.filter(v => v.status === 'stopped').length

  return (
    <DashRangeProvider>
    <div className="space-y-4">
      {/* greeting (Graphite only) and the shared chart range */}
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <DashGreeting />
        <span className="ml-auto"><RangePicker label={tUi('dash.range')} /></span>
      </div>

      <DashSection id="overview" title={tUi('dash.secOverview')}>
        {/* the node on the left; on the right — metric collection and alerts (links to Events) */}
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <NodeCard />
          <OverviewStatus />
        </div>
        <KpiCards running={running} stopped={stopped} />
      </DashSection>

      <DashSection id="guests" title={t('guests')} grafana={[{ dashboard: 'proxmox', label: 'Proxmox' }]}>
        <GuestsTable />
      </DashSection>

      {on('ipmi') && (
        <ServerProvider>
          <DashSection id="host" title={t('host')} actions={<ServerPicker />} grafana={[{ dashboard: 'ipmi', label: tUi('sensors') }]}>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <TemperatureCard />
              <FansCard />
              <PowerCard />
            </div>
          </DashSection>
        </ServerProvider>
      )}

      <DashSection id="storage" title={t('storage')} grafana={[{ dashboard: 'zfs', label: 'ZFS' }]}>
        <StorageSection />
      </DashSection>

      {on('smart') && (
        <DashSection id="disks" title={t('health')} grafana={[{ dashboard: 'smart', label: 'SMART' }]}>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="xl:col-span-2"><DisksCard /></div>
            <DiskTempChart />
          </div>
        </DashSection>
      )}

      <CustomTiles />
      <ModuleTiles initialModules={site.modules ?? {}} />

      {/* the gateway: the basics from any Linux gateway with node_exporter; nginx with its logs — only with the gateway module */}
      {(gatewayInstance(site) || on('gateway')) && (
        <DashSection id="gateway" title={t('gateway')} grafana={on('gateway') ? [{ dashboard: 'gateway' }] : []}>
          <div className="space-y-4">
            <GatewayOverview />
            {on('gateway') && <GatewayCard />}
          </div>
        </DashSection>
      )}

      {on('probes') && (
        <DashSection id="availability" title={tUi('dash.secAvailability')} grafana={[{ dashboard: 'blackbox' }]}>
          <AvailabilityCard />
        </DashSection>
      )}
    </div>
    </DashRangeProvider>
  )
}
