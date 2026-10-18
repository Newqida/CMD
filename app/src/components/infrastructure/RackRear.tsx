'use client'

// Rear views of the rack diagram: the server's back panel (expansion slots, BMC/COM/VGA, USB, NICs, PSUs)
// and the shelf's I/O modules (SAS P1/P2 and the USB-B service port, with the HBA port each one is cabled to).
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Usb } from 'lucide-react'
import type { rackOfKind } from '@/lib/devices'
import type { HwNic, HwSas, HardwareSnapshot } from '@/lib/collect/collectors/hardware'
import { type Health, type Hover, CHASSIS, EAR, BACK_GRID, SAS_DX, Row, TipBody, Jack, Psu, sinceShort } from './HardwareRackParts'

type ServerEntry = ReturnType<typeof rackOfKind<'server'>>[number]
type ShelfEntry = ReturnType<typeof rackOfKind<'shelf'>>[number]
type Server = HardwareSnapshot['servers'][number]
type Shelf = HardwareSnapshot['shelves'][number]

export function ShelfIoModules({ shelf, sas, server, shelfEntry, hover }: {
  shelf: Shelf; sas: HwSas; server?: ServerEntry; shelfEntry?: ShelfEntry; hover: Hover
}) {
  const t = useTranslations('infrastructure.hw')
  return (
              <div className="relative flex-1 flex flex-col gap-1.5">
                {shelf.ioModules.map((m, mi) => {
                  // the HBA port the module is really attached to; if the module does not answer — the port with the same letter
                  const port = sas.ports.find(p => p.port === m.hbaPort) ?? sas.ports.find(p => p.port === m.module) ?? sas.ports[mi]
                  const linked = m.present && (port?.lanesUp ?? 0) > 0
                  const p1Lost = !linked && !!(m.lostSince || port?.lostSince)
                  const usb = server?.entry.usbLinks?.find(x => x.to === shelfEntry?.entry.device && (x.module ?? shelf.ioModules[0]?.module) === m.module)
                  const sq = 'h-[32px] w-[32px] rounded-[3px] border text-xs font-mono flex items-center justify-center'
                  // the module does not answer: red if the link existed recently, otherwise grey "not connected"
                  const mh: Health = m.present ? (m.ok ? 'ok' : 'bad') : m.lostSince ? 'bad' : 'unknown'
                  return (
                    <div key={m.module}
                      {...hover(<TipBody title={t('ioModule', { m: m.module })} sub={t('ioModuleDetail', { m: m.module })} health={mh} healthLabel={t(mh === 'unknown' ? 'notConnected' : mh)}>
                        {!m.present && <Row k="" v={m.lostSince ? t('linkLost', { v: sinceShort(m.lostSince) }) : t('noAnswer')} tone={m.lostSince ? 'text-red-400' : 'text-text-muted'} />}
                        {port && <Row k="P1" v={linked ? `${server?.title ?? ''} · ${port.port} · ${t('sasLanes', { up: port.lanesUp, total: port.lanes, gbit: port.gbit })}` : p1Lost ? t('linkLost', { v: sinceShort((m.lostSince ?? port.lostSince) as number) }) : t('sasDown')} tone={linked ? undefined : p1Lost ? 'text-red-400' : 'text-text-muted'} />}
                        <Row k="P2" v={t('empty')} tone="text-text-muted" />
                        <Row k="USB-B" v={usb ? `${server?.title ?? ''} · USB${usb.port}` : t('empty')} tone={usb ? undefined : 'text-text-muted'} />
                      </TipBody>)}
                      className={`flex-1 min-h-[72px] rounded-[3px] border ${mh === 'ok' ? 'border-hw-border' : mh === 'bad' ? 'border-red-400/70' : 'border-hw-edge opacity-70'} bg-hw-panel flex items-center gap-3 pl-3 pr-[14px] cursor-default hover:border-accent/60 transition-colors`}>
                      <span className={`h-[7px] w-[7px] rounded-full ${mh === 'ok' ? 'bg-accent' : mh === 'bad' ? 'bg-red-400 hw-led-fault' : 'bg-text-muted/40'}`} />
                      <span className="text-xs font-mono text-text-primary">I/O {m.module}</span>
                      {/* USB-B service port */}
                      <span className="flex flex-col items-center gap-[2px]">
                        <span className={`${sq} ${usb ? 'border-amber-400/70 bg-amber-400/10' : 'border-hw-edge bg-black/50'}`}>{usb && <Usb size={15} className="text-amber-300" />}</span>
                        <span className={`text-xs font-mono leading-none ${usb ? 'text-text-primary' : 'text-text-muted/50'}`}>USB-B</span>
                      </span>
                      {/* SAS ports — square, in a row at the right edge */}
                      <span className="ml-auto flex gap-[6px]">
                        <span className={`${sq} ${linked ? 'border-amber-400/50 text-amber-200/80' : p1Lost ? 'border-red-400/80 text-red-300 hw-led-fault' : 'border-hw-edge text-text-muted/50'} bg-black/50`}>P1</span>
                        <span className={`${sq} border-hw-edge text-text-muted/50 bg-black/50 text-xs`}>P2</span>
                      </span>
                    </div>
                  )
                })}
              </div>
  )
}

export function ServerRear({ tpl, srv, hover, cards, sas, usbLink, nicTip, usbTarget }: {
  tpl: ServerEntry['tpl']; srv: Server; hover: Hover
  cards: ServerEntry['entry']['cards']; sas: HwSas
  usbLink: (n: number) => { to: string; note?: string } | undefined
  nicTip: (n: HwNic) => ReactNode
  usbTarget: (to: string) => string
}) {
  const t = useTranslations('infrastructure.hw')
  return (
          <div className={`${CHASSIS} flex items-stretch gap-2 p-1.5`}>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
            <div className={BACK_GRID}>
              {/* column 1 */}
              <div className="flex flex-col gap-1.5">
                <SlotBox n={tpl.back.slots[0]} cards={cards} sas={sas} hover={hover} />
                <div className="flex-1 rounded-sm bg-hw-deep border border-hw-edge-dim px-3 py-2 flex items-end justify-around gap-3">
                  <Jack big wide up={srv.bmc ? srv.bmc.reachable : null} activity={0} label={tpl.back.bmc.label} hover={hover} tone="bg-pink-400"
                    tip={<TipBody title={t('bmc', { name: tpl.back.bmc.name })} sub={srv.bmc ? `${srv.bmc.ip} · ${srv.bmc.nicMode}` : undefined}
                      health={srv.bmc?.reachable ? 'ok' : 'warn'} healthLabel={t(srv.bmc?.reachable ? 'online' : 'offline')}>
                      <div className="text-xs text-text-muted/80">{t(srv.bmc?.reachable ? 'bmcUp' : 'bmcDown')}</div>
                    </TipBody>} />
                  {/* each connector has its own tip: what it is and that nothing is plugged in */}
                  <div className="flex items-end gap-3">
                    <span {...hover(<TipBody title={t('portCom')} sub={t('notConnected')} health="empty" healthLabel={t('empty')} />)} className="flex flex-col items-center gap-[2px] cursor-default"><span className="w-[52px] h-[20px] rounded-[3px] border border-hw-edge bg-black/50" /><span className="text-xs font-mono leading-none text-text-muted/40">COM</span></span>
                    <span {...hover(<TipBody title={t('portVga')} sub={t('notConnected')} health="empty" healthLabel={t('empty')} />)} className="flex flex-col items-center gap-[2px] cursor-default"><span className="w-[52px] h-[20px] rounded-[3px] border border-hw-edge bg-hw-lcd-bg" /><span className="text-xs font-mono leading-none text-text-muted/40">VGA</span></span>
                  </div>
                </div>
              </div>
              {/* column 2 */}
              <div className="flex flex-col gap-1.5">
                <SlotBox n={tpl.back.slots[1]} cards={cards} sas={sas} hover={hover} />
                <div className="flex-1 rounded-sm bg-hw-deep border border-hw-edge-dim px-3 py-2 flex items-end justify-around gap-3">
                  <div className="flex flex-col items-center gap-[3px]">
                  <div className="flex gap-[6px]">
                    {Array.from({ length: tpl.back.usb }, (_, i) => i + 1).map(n => {
                      const l = usbLink(n)
                      return (
                        <span key={n} {...hover(<TipBody title={l ? `${t('usbN', { n, total: tpl.back.usb })} → ${usbTarget(l.to)}` : t('usbN', { n, total: tpl.back.usb })} sub={l?.note} health={l ? 'ok' : 'empty'} healthLabel={t(l ? 'ok' : 'empty')} />)}
                          className={`h-[15px] w-[34px] rounded-[2px] border cursor-default flex items-center justify-center ${l ? 'border-amber-400/70 bg-amber-400/15' : 'border-hw-edge bg-black/50'}`}>
                          <span className={`h-[4px] w-[22px] rounded-[1px] ${l ? 'bg-amber-300/80' : 'bg-hw-edge-dim'}`} />
                        </span>
                      )
                    })}
                  </div>
                  <span className="text-xs font-mono leading-none text-text-muted">USB</span>
                  </div>
                  <div className="flex gap-[8px]">
                    {srv.nics.map(n => <Jack key={n.dev} big up={n.up} activity={n.rxBps + n.txBps} label={n.label} tip={nicTip(n)} hover={hover} lost={!n.up && !!n.lostSince} />)}
                  </div>
                </div>
              </div>
              {/* column 3: two power supplies */}
              <div className="flex gap-2">
                {srv.psus.map(p => {
                  const h: Health = p.watts > 5 ? 'ok' : 'bad'
                  return <Psu key={p.n} title={t('psuN', { n: p.n })} health={h} value={`${p.watts} W`} hover={hover}
                    tip={<TipBody title={t('psuN', { n: p.n })} sub={tpl.back.psus.spec} health={h} healthLabel={t(h)}>
                      <Row k="" v={t('psuDetail', { v: p.volts.toFixed(0), a: p.amps.toFixed(2), w: p.watts })} />
                    </TipBody>} />
                })}
              </div>
            </div>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
          </div>
  )
}

// rear expansion slot of the server: a card with external SAS (site.json → rack → cards) or a blank
function SlotBox({ n, cards, sas, hover }: { n: number | undefined; cards: ServerEntry['entry']['cards']; sas: HwSas; hover: Hover }) {
  const t = useTranslations('infrastructure.hw')
      if (n === undefined) return null
      const card = cards?.find(c => c.slot === n)
      if (!card || !(card.sasPorts ?? 0)) {
        return (
          <div {...hover(<TipBody title={card ? card.name : t('slotEmpty', { n })} health="empty" healthLabel={t('empty')} />)}
            className="h-[40px] rounded-[2px] border border-hw-edge-dim bg-black/40 flex items-center px-2 text-xs font-mono text-text-muted/50 cursor-default"
            style={{ backgroundImage: 'repeating-linear-gradient(90deg, transparent 0 7px, rgba(255,255,255,0.04) 7px 9px)' }}>
            PCIe {n}{card ? ` · ${card.name}` : ''}
          </div>
        )
      }
      return (
        <div className="h-[40px] rounded-[2px] border border-hw-border bg-hw-panel relative flex items-center px-2">
          <span className="text-[0.625rem] font-mono text-text-muted truncate max-w-[30%]" title={`PCIe ${n} · ${card.name}`}>PCIe {n} · {card.name}</span>
          {sas.ports.map((p, i) => {
            // red only if the link existed and was lost; a port that has been empty for a long time is grey
            const h: Health = p.lanesUp === 0 ? (p.lostSince ? 'bad' : 'unknown') : p.lanesUp < p.lanes ? 'warn' : 'ok'
            return (
              <span key={p.port}
                {...hover(<TipBody title={t('hbaPort', { name: card.name, port: p.port })} sub={t('hbaDetail')} health={h} healthLabel={t(h === 'unknown' ? 'notConnected' : h)}>
                  <Row k="" v={p.lanesUp ? t('sasLanes', { up: p.lanesUp, total: p.lanes, gbit: p.gbit }) : p.lostSince ? t('linkLost', { v: sinceShort(p.lostSince) }) : t('sasDown')} />
                </TipBody>)}
                style={{ left: `calc(50% ${i === 0 ? '-' : '+'} ${SAS_DX}px)` }}
                className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[46px] h-[20px] rounded-[2px] border text-xs font-mono flex items-center justify-center cursor-default ${h === 'ok' ? 'border-amber-400/30 text-amber-200/70 hover:border-amber-400/80 hover:text-amber-200' : h === 'warn' ? 'border-yellow-400/70 text-yellow-300' : h === 'bad' ? 'border-red-400 text-red-300 hw-led-fault' : 'border-hw-edge text-text-muted/60'} transition-colors`}>
                {p.port}
              </span>
            )
          })}
        </div>
      )
}
