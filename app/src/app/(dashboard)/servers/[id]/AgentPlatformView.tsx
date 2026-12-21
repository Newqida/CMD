'use client'

// The top of a server's page, drawn by the very cards of /platform: the node, the load of every thread, the
// network, CPU and RAM with their ranges — and on a Proxmox host whose Proxmox is connected, CT/VM, the task
// log and the guests with their power buttons. The data is that server's (lib/agentDashboard.ts), handed to
// the cards through AggOverride; a server with no hypervisor gets the same cards from its metrics alone.
//
// A Proxmox host whose Proxmox is not connected yet also says how to connect it, in one step.
// The first answer comes with the page (page.tsx), so nothing is drawn twice; the polling keeps it fresh.

import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { PlugZap } from 'lucide-react'
import type { AggEntry } from '@/lib/agg'
import { usePolling } from '@/lib/usePolling'
import { AggOverrideProvider } from '@/lib/aggOverride'
import { DashRangeProvider, RangePicker } from '@/components/dashboard/RangeContext'
import DashSection from '@/components/dashboard/DashSection'
import NodeCard from '@/components/dashboard/NodeCard'
import KpiCards from '@/components/dashboard/KpiCards'
import GuestsTable from '@/components/dashboard/GuestsTable'
import { ServerProvider } from '@/components/dashboard/ServerContext'
import TemperatureCard from '@/components/dashboard/TemperatureCard'
import FansCard from '@/components/dashboard/FansCard'
import PowerCard from '@/components/dashboard/PowerCard'
import StorageSection from '@/components/dashboard/StorageSection'
import DisksCard from '@/components/dashboard/DisksCard'
import DiskTempChart from '@/components/dashboard/DiskTempChart'

export interface DashResp {
  platform: { ok: true; address: string; node: string; collector?: string } | { ok: false; reason: string }
  entries: Record<string, AggEntry>
  mayControl: boolean
}

/** An entry with something to draw: there, and not an error instead of data. */
export function has(d: DashResp | null, key: string): boolean {
  const x = d?.entries[key]?.data as { error?: string | null } | null | undefined
  return Boolean(x) && !x?.error
}

export default function AgentPlatformView({ serverId, hostname, isProxmox, initial, drives }: {
  serverId: string; hostname: string
  /** the machine is a Proxmox host: without its Proxmox connected the page says how to connect it */
  isProxmox: boolean
  /** the answer the page was drawn with */
  initial: DashResp | null
  /** the disks as the agent's snapshot lists them — drawn while nobody reads their SMART */
  drives?: ReactNode
}) {
  const t = useTranslations('servers.platform')
  const tUi = useTranslations('ui')
  const tSec = useTranslations('dashboard.sections')
  const [data, setData] = useState<DashResp | null>(initial)

  usePolling(async (alive) => {
    const r = await fetch(`/api/servers/${encodeURIComponent(serverId)}/platform`, { cache: 'no-store' }).catch(() => null)
    // a failed refresh keeps what is on the screen rather than blanking it
    if (!r || !r.ok) return
    const j = (await r.json()) as DashResp
    if (alive()) setData(j)
  }, 10000, [serverId])

  if (!data) return null
  const pve = data.platform.ok ? data.platform : null

  const thermal = has(data, 'ipmi.thermal'), temps = has(data, 'slow.hostTemps'), power = has(data, 'slow.power')
  const guests = (data.entries['normal.guests']?.data ?? []) as { status?: string }[]
  const list = Array.isArray(guests) ? guests : []
  return (
    <AggOverrideProvider value={{ entries: data.entries, loading: false, serverId, nodeName: pve?.node ?? hostname, mayControl: data.mayControl }}>
      <DashRangeProvider>
        <div className="space-y-4">
          {isProxmox && !data.platform.ok && <ConnectHint reason={data.platform.reason} hostname={hostname} />}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            {pve && <span className="text-xs text-text-muted">{pve.collector ? t('readBy', { address: pve.address, collector: pve.collector }) : t('through', { address: pve.address })}</span>}
            <span className="ml-auto"><RangePicker label={tUi('dash.range')} /></span>
          </div>
          <DashSection id={`srv-${serverId}-overview`} title={tUi('dash.secOverview')}>
            <NodeCard />
            <KpiCards guests={Boolean(pve)} running={list.filter((g) => g.status === 'running').length} stopped={list.filter((g) => g.status === 'stopped').length} />
          </DashSection>
          {pve && (
            <DashSection id={`srv-${serverId}-guests`} title={tSec('guests')}>
              <GuestsTable />
            </DashSection>
          )}
          {/* the same sections as on /platform; one whose exporter is not there is left out rather than drawn empty */}
          {(thermal || temps || power) && (
            <ServerProvider>
              <DashSection id={`srv-${serverId}-host`} title={tSec('host')}>
                <div className={`grid grid-cols-1 gap-4 ${[thermal || temps, thermal, power].filter(Boolean).length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
                  {(thermal || temps) && <TemperatureCard />}
                  {thermal && <FansCard />}
                  {power && <PowerCard />}
                </div>
              </DashSection>
            </ServerProvider>
          )}
          {has(data, 'normal.storageLayout') && (
            <DashSection id={`srv-${serverId}-storage`} title={tSec('storage')}>
              <StorageSection />
            </DashSection>
          )}
          {has(data, 'normal.smart') ? (
            <DashSection id={`srv-${serverId}-health`} title={tSec('health')}>
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
                <div className="xl:col-span-2"><DisksCard /></div>
                <DiskTempChart />
              </div>
            </DashSection>
          ) : drives}
        </div>
      </DashRangeProvider>
    </AggOverrideProvider>
  )
}

/** Why the Proxmox side is not there, and the one command that connects it. */
function ConnectHint({ reason, hostname }: { reason: string; hostname: string }) {
  const t = useTranslations('servers.platform')
  const cmd = 'sudo cmd-agent-setup-proxmox'
  return (
    <div className="bg-surface border border-accent/30 rounded-xl p-4 space-y-2">
      <div className="flex items-center gap-2 text-sm text-text-primary font-medium"><PlugZap size={15} className="text-accent" />{t('connectTitle')}</div>
      <p className="text-xs text-text-muted">{t(`why.${reason === 'no-tunnel' || reason === 'disabled' || reason === 'broken' ? reason : 'no-platform'}`)}</p>
      <p className="text-xs text-text-muted">{t('connectHow', { host: hostname })}</p>
      <pre className="text-xs font-mono bg-bg border border-border rounded-md px-3 py-2 overflow-x-auto select-all">{cmd}</pre>
      <p className="text-xs text-text-muted">{t('connectWhat')}</p>
    </div>
  )
}
