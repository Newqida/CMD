'use client'

// The switch of the rack diagram, front side: status block, port blocks, uplinks and SFP slots.
// Every port has a tip with its speed, traffic, errors and what is seen behind it.
import { useTranslations } from 'next-intl'
import type { rackOfKind } from '@/lib/devices'
import type { HwSwitchPort, HwSwitch, HwNetDevice } from '@/lib/collect/collectors/hardware'
import { type Health, type Hover, CHASSIS, EAR, fmtRate, Row, TipBody, Jack, DevHeader, Chip, sinceShort } from './HardwareRackParts'

interface Props {
  entry: ReturnType<typeof rackOfKind<'switch'>>[number]
  sw: HwSwitch
  net: HwNetDevice[]
  hover: Hover
  peerName: (p: string) => string
}

export default function RackSwitch({ entry: swR, sw, net, hover, peerName }: Props) {
  const t = useTranslations('infrastructure.hw')
    const swT = swR.tpl
  const portTip = (p: HwSwitchPort) => <SwitchPortTip p={p} tpl={swT} peerName={peerName} />

    return (
      <div key={sw.key} className="mb-2" data-dev={sw.key}>
      <DevHeader name={swR.title ?? sw.name} side={t('front')}>
        <Chip tone={sw.up ? 'text-accent' : sw.up === false ? 'text-red-400' : undefined}>{t('portsUp')}: {sw.ports.filter(p => p.up).length} / {sw.ports.length}</Chip>
      </DevHeader>
      <div className={`${CHASSIS} flex items-stretch gap-2 p-1.5`}>
        <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
        <div
          {...hover(
            <TipBody title={sw.name} sub={t('netRole.switch')} health={sw.up ? 'ok' : sw.up === false ? 'bad' : 'unknown'} healthLabel={t(sw.up ? 'online' : sw.up === false ? 'offline' : 'unknown')}>
              <Row k="IP" v={net.find(d => d.kind === 'switch')?.ip ?? '—'} />
              {sw.uptimeSec !== null && <Row k={t('swUptime')} v={`${Math.floor(sw.uptimeSec / 86400)}d ${Math.floor((sw.uptimeSec % 86400) / 3600)}h`} />}
              <Row k={t('portsUp')} v={`${sw.ports.filter(p => p.up).length} / ${sw.ports.length}`} />
            </TipBody>,
          )}
          className="shrink-0 w-[104px] rounded-xs bg-hw-panel border border-hw-edge-dim px-2 py-1.5 flex flex-col items-center justify-center gap-1.5 text-center cursor-default"
        >
          <span className="text-xs text-text-primary leading-tight">{swT.vendor}<br /><span className="font-normal text-text-muted text-xs">{swT.model}</span></span>
          <div className="flex items-center gap-2 text-[9px] font-mono text-text-muted">
            <span className="flex items-center gap-1"><span className={`h-[5px] w-[5px] rounded-full ${sw.up ? 'bg-accent' : 'bg-white/10'}`} />PWR</span>
            <span className="flex items-center gap-1"><span className={`h-[5px] w-[5px] rounded-full ${sw.up === false ? 'bg-orange-400 hw-led-fault' : 'bg-white/10'}`} />FAULT</span>
          </div>
        </div>
        {/* 24 10/100 ports: two blocks of 6 columns, odd ports on top; the blocks span the full width */}
        <div className="flex-1 flex items-stretch justify-end gap-2 overflow-x-auto">
          {Array.from({ length: Math.ceil(swT.ports.count / swT.ports.block) }, (_, block) => (
            <div key={block} className="shrink-0 grid grid-flow-col gap-x-[8px] gap-y-[6px] rounded-xs bg-hw-panel border border-hw-edge-dim px-2.5 py-2" style={{ gridTemplateRows: `repeat(${swT.ports.rows ?? 2}, auto)` }}>
              {sw.ports.filter(p => p.port <= swT.ports.count && !swT.uplinks.ports.includes(p.port) && Math.floor((p.port - 1) / swT.ports.block) === block).map(p => (
                <Jack key={p.port} big up={p.up} activity={p.rxBps + p.txBps} label={String(p.port)} tip={portTip(p)} hover={hover} tone={p.errors > 0 ? 'bg-yellow-400' : undefined} lost={!p.up && !!p.lostSince} anchor={`nic:${p.port}`} />
              ))}
            </div>
          ))}
          {/* uplinks: RJ-45 on top, SFP/mini-GBIC slots below */}
          {swT.uplinks.ports.length > 0 && <div className="shrink-0 rounded-xs bg-hw-panel border border-hw-edge-dim px-2.5 py-2 flex flex-col justify-between gap-[6px]">
            <div className="flex gap-[10px]">
              {sw.ports.filter(p => swT.uplinks.ports.includes(p.port)).map(p => (
                <Jack key={p.port} big up={p.up} activity={p.rxBps + p.txBps} label={String(p.port)} tip={portTip(p)} hover={hover} wide lost={!p.up && !!p.lostSince} anchor={`nic:${p.port}`} />
              ))}
            </div>
            <div className="flex gap-[10px]">
              {swT.sfp.map(n => (
                <div key={n} {...hover(<TipBody title={t('sfp', { n })} health="empty" healthLabel={t('empty')} />)}
                  className="w-[42px] h-[16px] rounded-[1px] border border-hw-edge-dim bg-black/50 cursor-default" />
              ))}
            </div>
          </div>}
        </div>
        <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
      </div>
      </div>
    )
}

/** tooltip of one switch port: speed, traffic, errors and the devices seen behind it */
export function SwitchPortTip({ p, tpl: swT, peerName }: { p: HwSwitchPort; tpl: Props['entry']['tpl']; peerName: (p: string) => string }) {
  const t = useTranslations('infrastructure.hw')
    const h: Health = p.up ? (p.errors > 0 ? 'warn' : 'ok') : p.lostSince ? 'bad' : 'empty'
    return (
      <TipBody title={t('swPort', { n: p.port })} sub={swT.uplinks.ports.includes(p.port) ? swT.uplinks.label : swT.ports.label} health={h} healthLabel={p.up ? t(h) : p.lostSince ? t('linkLost', { v: sinceShort(p.lostSince) }) : t('noLink')}>
        {p.up && <Row k={t('speed')} v={t('mbit', { v: p.speedMbps })} />}
        {p.up && <Row k={t('traffic')} v={`↓ ${fmtRate(p.rxBps)} · ↑ ${fmtRate(p.txBps)}`} tone="text-accent" />}
        {p.errors > 0 && <Row k={t('errors1h')} v={p.errors} tone="text-yellow-400" />}
        {p.macs > 0 && <Row k={t('macs')} v={p.macs} />}
        {(p.devices ?? []).length > 0 && (
          <div className="pt-1">
            <div className="text-text-muted text-xs">{t('connected')}</div>
            {/* identified ones first: site devices, Proxmox containers and VMs, DNS names; then by vendor */}
            {[...p.devices].sort((a, b) => Number(!!b.known || !!b.name) - Number(!!a.known || !!a.name)).slice(0, 8).map(d => (
              <div key={d.mac} className="flex items-baseline gap-2 font-mono">
                <span className="text-text-primary truncate">{d.known ? peerName(d.known) : d.name || (d.vendor === 'random' ? t('randomMac') : d.vendor || t('unknownDevice'))}</span>
                {d.ip && <span className="text-text-muted text-xs">{d.ip}</span>}
                <span className="ml-auto text-text-muted text-xs">{d.mac}</span>
              </div>
            ))}
            {p.devices.length > 8 && <div className="text-text-muted text-xs">+{p.devices.length - 8}</div>}
          </div>
        )}
        {p.up && p.macs === 0 && <div className="text-xs text-text-muted pt-1">{t('noMac')}</div>}
      </TipBody>
    )
  }
