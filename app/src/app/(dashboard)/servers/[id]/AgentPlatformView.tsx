'use client'

// The top of a Proxmox server's page, drawn by the very cards of /platform: the node, the load of every
// thread, the network, CT/VM, CPU and RAM with their ranges, the task log and the guests with their power
// buttons. The data is that server's (lib/agentDashboard.ts), handed to the cards through AggOverride.
//
// Until its Proxmox is connected the page says how to connect it, in one step, instead of a row of dashes.

import { useState } from 'react'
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

interface Resp {
  platform: { ok: true; address: string; node: string } | { ok: false; reason: string }
  entries: Record<string, AggEntry>
  mayControl: boolean
}

export default function AgentPlatformView({ serverId, hostname, onConnected }: {
  serverId: string; hostname: string
  /** told once whether the Proxmox side is there, so the page can drop the tiles it would repeat */
  onConnected: (yes: boolean) => void
}) {
  const t = useTranslations('servers.platform')
  const tUi = useTranslations('ui')
  const tSec = useTranslations('dashboard.sections')
  const [data, setData] = useState<Resp | null>(null)

  usePolling(async (alive) => {
    const r = await fetch(`/api/servers/${encodeURIComponent(serverId)}/platform`, { cache: 'no-store' }).catch(() => null)
    // no answer is "not connected" for the page: it then draws the plain tiles instead of waiting forever
    if (!r || !r.ok) { if (alive()) onConnected(false); return }
    const j = (await r.json()) as Resp
    if (!alive()) return
    setData(j)
    onConnected(j.platform.ok)
  }, 10000, [serverId])

  if (!data) return null
  if (!data.platform.ok) return <ConnectHint reason={data.platform.reason} hostname={hostname} />

  const guests = (data.entries['normal.guests']?.data ?? []) as { status?: string }[]
  const list = Array.isArray(guests) ? guests : []
  return (
    <AggOverrideProvider value={{ entries: data.entries, loading: false, serverId, nodeName: data.platform.node, mayControl: data.mayControl }}>
      <DashRangeProvider>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs text-text-muted">{t('through', { address: data.platform.address })}</span>
            <span className="ml-auto"><RangePicker label={tUi('dash.range')} /></span>
          </div>
          <DashSection id={`srv-${serverId}-overview`} title={tUi('dash.secOverview')}>
            <NodeCard />
            <KpiCards running={list.filter((g) => g.status === 'running').length} stopped={list.filter((g) => g.status === 'stopped').length} />
          </DashSection>
          <DashSection id={`srv-${serverId}-guests`} title={tSec('guests')}>
            <GuestsTable />
          </DashSection>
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
