'use client'

import { memo } from 'react'
import { Handle, Position, NodeProps } from 'reactflow'
import { Server, Cpu, Globe, ShieldCheck, Cog, Circle } from 'lucide-react'

// Каждый VLAN — свой цвет обводки. Соответствует firewall секциям в rc.vlan*.
// undefined VLAN (main / 0) → нейтральный border.
export const VLAN_STYLE: Record<number, { border: string; dot: string; label: string }> = {
  0:  { border: 'border-text-muted/40',   dot: 'bg-text-muted',   label: 'main' },
  10: { border: 'border-blue-500/60',     dot: 'bg-blue-400',     label: 'monitoring' },
  20: { border: 'border-purple-500/60',   dot: 'bg-purple-400',   label: 'servers' },
  30: { border: 'border-emerald-500/60',  dot: 'bg-emerald-400',  label: 'services' },
  40: { border: 'border-secondary/60',    dot: 'bg-secondary',    label: 'devops' },
  99: { border: 'border-red-500/50',      dot: 'bg-red-400',      label: 'isolated' },
}

function statusDot(status?: string | number | boolean | null) {
  const s = String(status ?? '').toLowerCase()
  if (s === 'running') return 'bg-accent'
  if (s === 'stopped') return 'bg-text-muted'
  return 'bg-yellow-400'
}

// Live overlay пороги — общие для всех узловых типов:
//   spike:   CPU >= 80 % (5m avg) → пульсация border-accent, живая точка
//   probe:   probeUp === false     → красный border override
const CPU_SPIKE = 80

interface LiveState { cpu?: number; probeUp?: boolean | null }

function liveClasses(live?: LiveState) {
  const spike = live?.cpu != null && live.cpu >= CPU_SPIKE
  const down  = live?.probeUp === false
  // red border > spike animation > default
  const border = down ? 'border-red-500 shadow-[0_0_12px_rgba(239,68,68,0.35)]' : ''
  const anim   = spike && !down ? 'animate-[pulseBorder_1.4s_ease-in-out_infinite]' : ''
  return { border, anim, spike, down }
}

const HostNode = memo(function HostNode({ data }: NodeProps) {
  const meta = data.meta ?? {}
  const live = data.live as LiveState | undefined
  const lc = liveClasses(live)
  return (
    <div className={`bg-surface border-2 ${lc.border || 'border-accent/60'} ${lc.anim} rounded-xl px-4 py-3 min-w-[220px] shadow-lg`}>
      <div className="flex items-center gap-2 mb-2">
        <Server size={16} className="text-accent" />
        <span className="text-text-primary text-sm font-bold flex-1">{data.label}</span>
        {live?.cpu != null && (
          <span className={`font-mono text-[0.6875rem] ${lc.spike ? 'text-red-400' : 'text-text-muted'}`}>
            {live.cpu.toFixed(0)}%
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[0.75rem] font-mono text-text-muted">
        <div>IP</div>          <div className="text-text-primary">{String(meta.ip ?? '—')}</div>
        <div>CPU</div>         <div className="text-text-primary truncate">{String(meta.cpuModel ?? '—')}</div>
        <div>RAM</div>         <div className="text-text-primary">{String(meta.ram ?? '—')}</div>
        <div>PVE</div>         <div className="text-text-primary">{String(meta.pveVer ?? '—')}</div>
      </div>
      <Handle type="source" position={Position.Bottom} className="!bg-accent" />
      <Handle type="target" position={Position.Top}    className="!bg-accent" />
    </div>
  )
})

const CTNode = memo(function CTNode({ data }: NodeProps) {
  const meta = data.meta ?? {}
  const vlan = Number(meta.vlan ?? 0)
  const vs = VLAN_STYLE[vlan] ?? VLAN_STYLE[0]
  const isVM = data.kind === 'vm'
  const live = data.live as LiveState | undefined
  const lc = liveClasses(live)
  return (
    <div className={`bg-surface border ${lc.border || vs.border} ${lc.anim} rounded-lg px-3 py-2 min-w-[180px]`}>
      <div className="flex items-center gap-2">
        {isVM ? <Cpu size={12} className="text-text-muted" /> : <Cog size={12} className="text-text-muted" />}
        <span className="text-text-primary text-xs font-mono truncate flex-1">
          {data.label}
        </span>
        {live?.cpu != null && (
          <span className={`text-[0.6875rem] font-mono tabular-nums ${lc.spike ? 'text-red-400' : 'text-text-muted'}`}>
            {live.cpu.toFixed(0)}
          </span>
        )}
        <span className={`w-1.5 h-1.5 rounded-full ${lc.down ? 'bg-red-500 animate-pulse' : statusDot(meta.status)} shrink-0`} />
      </div>
      <div className="flex items-center gap-2 mt-1 text-[0.6875rem] text-text-muted font-mono">
        <span className={`px-1 py-0 rounded ${vs.dot} bg-opacity-20 text-[0.6875rem]`}>
          <span className={`inline-block w-1 h-1 rounded-full ${vs.dot} mr-0.5`} />
          VLAN {vlan || 'main'}
        </span>
        {meta.ip && <span className="truncate">{String(meta.ip)}</span>}
        {lc.down && <span className="text-red-400 ml-auto">probe DOWN</span>}
      </div>
      <Handle type="target" position={Position.Top}    className="!bg-text-muted !w-1.5 !h-1.5" />
      <Handle type="source" position={Position.Bottom} className="!bg-text-muted !w-1.5 !h-1.5" />
    </div>
  )
})

const ExternalNode = memo(function ExternalNode({ data }: NodeProps) {
  const meta = data.meta ?? {}
  const icon = data.label === 'Cloudflare'   ? <Globe       size={12} className="text-orange-400" />
             : data.label === 'ZeroTier'     ? <ShieldCheck size={12} className="text-blue-400"   />
             : data.label === 'iDRAC · BMC'  ? <Circle      size={12} className="text-red-400"    />
             : <Globe size={12} />
  return (
    <div className="bg-background border border-border rounded-full px-3 py-1.5 flex items-center gap-2 shadow-md">
      {icon}
      <span className="text-text-primary text-xs">{data.label}</span>
      {meta.ip && <span className="text-text-muted text-[0.6875rem] font-mono">{String(meta.ip)}</span>}
      <Handle type="source" position={Position.Bottom} className="!bg-text-muted !w-1.5 !h-1.5" />
    </div>
  )
})

export const nodeTypes = {
  host:     HostNode,
  ct:       CTNode,
  vm:       CTNode,
  external: ExternalNode,
}
