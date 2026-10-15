import { getAllVMs } from '@/lib/proxmox'
import DashSection from '@/components/dashboard/DashSection'
import CustomTiles from '@/components/dashboard/CustomTiles'
import DiskTempChart from '@/components/dashboard/DiskTempChart'
import { DashRangeProvider, RangePicker } from '@/components/dashboard/RangeContext'
import { loadInventory, moduleOn, type ModuleName } from '@/lib/inventory'
import ResourceStackedChart from '@/components/dashboard/ResourceStackedChart'
import CpuDonutCard from '@/components/dashboard/CpuDonutCard'
import KpiCards from '@/components/dashboard/KpiCards'
import NodeCard from '@/components/dashboard/NodeCard'
import AlertsSummaryPill from '@/components/dashboard/AlertsSummaryPill'
import BackupStatusPill from '@/components/dashboard/BackupStatusPill'
import SnapshotStatusPill from '@/components/dashboard/SnapshotStatusPill'
import MetricsHealthCard from '@/components/dashboard/MetricsHealthCard'
import TemperatureCard from '@/components/dashboard/TemperatureCard'
import FansCard from '@/components/dashboard/FansCard'
import PowerCard from '@/components/dashboard/PowerCard'
import ZFSMonitorRow from '@/components/dashboard/ZFSMonitorRow'
import VdevIOChart from '@/components/dashboard/VdevIOChart'
import StoragesOverview from '@/components/dashboard/StoragesOverview'
import SectionHeader from '@/components/dashboard/SectionHeader'
import DisksCard from '@/components/dashboard/DisksCard'
import AvailabilityCard from '@/components/dashboard/AvailabilityCard'
import GatewayCard from '@/components/dashboard/GatewayCard'
import { getTranslations } from 'next-intl/server'

export const dynamic = 'force-dynamic'

export default async function Dashboard() {
  const node = process.env.PROXMOX_NODE ?? ''
  const vms = await getAllVMs(node)

  const t = await getTranslations('dashboard.sections')
  const tUi = await getTranslations('ui')
  // модули площадки (site.json): выключенный модуль — блок не показываем
  const site = loadInventory()
  const on = (m: ModuleName) => moduleOn(m, site)
  const running = vms.filter(v => v.status === 'running').length
  const stopped = vms.filter(v => v.status === 'stopped').length

  return (
    <DashRangeProvider>
    <div className="space-y-4">
      {/* общий интервал для графиков */}
      <div className="flex justify-end"><RangePicker label={tUi('dash.range')} /></div>

      <DashSection id="overview" title={tUi('dash.secOverview')}>
        {/* состояние одной строкой: алерты, снимок, бэкапы, цели Prometheus; ниже — узел во всю ширину */}
        <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 2xl:grid-cols-4">
          <AlertsSummaryPill />
          <SnapshotStatusPill />
          <BackupStatusPill />
          <MetricsHealthCard />
        </div>
        <NodeCard />
        <KpiCards running={running} stopped={stopped} />
      </DashSection>

      <DashSection id="guests" title={t('guests')} grafana={[{ dashboard: 'proxmox', label: 'Proxmox' }]}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2"><ResourceStackedChart /></div>
          <CpuDonutCard />
        </div>
      </DashSection>

      {on('ipmi') && (
        <DashSection id="host" title={t('host')} grafana={[{ dashboard: 'ipmi', label: tUi('sensors') }]}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <TemperatureCard />
            <FansCard />
            <PowerCard />
          </div>
        </DashSection>
      )}

      <DashSection id="storage" title={t('storage')} grafana={[{ dashboard: 'zfs', label: 'ZFS' }]}>
        <ZFSMonitorRow />
        <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-5">
          <StoragesOverview bare />
          <div className="h-px bg-border/60" />
          <VdevIOChart bare />
        </div>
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

      {on('gateway') && (
        <DashSection id="gateway" title={t('gateway')} grafana={[{ dashboard: 'gateway' }]}>
          <GatewayCard />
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
