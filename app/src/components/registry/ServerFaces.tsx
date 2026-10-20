// Rack server faces drawn like the real machine (proportions checked against vendor Visio stencils):
// front — control panel, drive caddies in their real orientation, USB/VGA; rear — PCIe slots over the I/O row
// (BMC, serial, VGA, USB, NICs) and the power supplies on the right. Plain HTML/flex, so it scales with the rack.
import type { BayLayout, TowerTemplate } from '@/lib/devices'


/** a hot-swap drive caddy: dark carrier, light release handle, activity/status LEDs */
function Caddy({ vertical }: { vertical: boolean }) {
  return (
    <span className={`relative rounded-[1px] bg-zinc-800 border border-zinc-500/70 flex ${vertical ? 'flex-col-reverse' : ''} overflow-hidden`}>
      <span className={`${vertical ? 'h-[22%] w-full' : 'w-[22%] h-full'} bg-zinc-400/70`} />
      <span className={`flex-1 ${vertical ? 'bg-[repeating-linear-gradient(0deg,transparent_0_2px,rgba(0,0,0,0.5)_2px_3px)]' : 'bg-[repeating-linear-gradient(90deg,transparent_0_2px,rgba(0,0,0,0.5)_2px_3px)]'}`} />
      <span className={`absolute ${vertical ? 'top-[2px] left-1/2 -translate-x-1/2 flex-col' : 'right-[2px] top-1/2 -translate-y-1/2'} flex gap-[1px]`}>
        <span className="w-[2px] h-[2px] rounded-full bg-emerald-400/90" />
        <span className="w-[2px] h-[2px] rounded-full bg-sky-300/70" />
      </span>
    </span>
  )
}

function Bays({ bays, flow }: { bays: BayLayout; flow?: 'row' | 'column' }) {
  const vertical = bays.orientation === 'vertical'
  return (
    <div className="grid gap-[1px] flex-1 min-w-0" style={{ gridTemplateColumns: `repeat(${bays.cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${bays.rows}, minmax(0,1fr))`, gridAutoFlow: flow ?? (vertical ? 'column' : 'row') }}>
      {Array.from({ length: bays.count }, (_, i) => <Caddy key={i} vertical={vertical} />)}
    </div>
  )
}

const Usb = () => <span className="w-[7px] h-[3px] rounded-[0.5px] bg-black border border-sky-300/50" title="USB" />

/** a tower server from the front, standing next to the rack */
export function TowerFront({ tpl }: { tpl: TowerTemplate }) {
  const b = tpl.front.bays
  return (
    <div className="flex flex-col gap-1 flex-1">
      {tpl.front.optical && <span className="h-2.5 rounded-[1px] bg-black/70 border border-zinc-400/40" />}
      <Bays bays={{ ...b, cols: b.count <= 4 ? Math.min(2, b.count) : b.cols, rows: Math.ceil(b.count / (b.count <= 4 ? Math.min(2, b.count) : b.cols)) }} flow="row" />
      <span className="flex gap-[2px] justify-center">{Array.from({ length: tpl.front.usb }, (_, i) => <Usb key={i} />)}</span>
    </div>
  )
}
