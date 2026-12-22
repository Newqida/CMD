// A device face at its real proportions with what belongs around it: a rack device has a mounting ear on each side,
// which is no part of the case; a tower, a desktop box or a mini-PC on a shelf has none. The caller gives the size.
import type { CSSProperties, ReactNode } from 'react'
import Face, { RackEar, type FaceState } from './Face'
import { RACK_MM, type Frame } from '@/lib/face/auto'
import type { FaceElement } from '@/lib/face/types'

/** width / height of the whole thing, ears included */
export const frameAspect = (f: Frame) => (f.kind === 'own' ? f.panelMm : RACK_MM) / f.heightMm
/** how wide it is beside a full 19-inch panel, % */
export const frameWidth = (f: Frame) => Math.min(100, ((f.kind === 'own' ? f.panelMm : RACK_MM) / RACK_MM) * 100)
/** a tower at the scale of a rack would fill the screen: it is drawn at this share of it, its ports still legible */
export const TOWER_SCALE = 0.62

export default function RackPanel({ frame, elements, state = null, model, children, className = '', style, ...rest }: {
  frame: Frame; elements: FaceElement[]; state?: FaceState | null; model?: string; children?: ReactNode; className?: string; style?: CSSProperties; title?: string
}) {
  const face = <Face elements={elements} units={frame.units} panelMm={frame.panelMm} ears={frame.kind === 'ears'} state={state} model={model}>{children}</Face>
  return (
    <div {...rest} className={`relative ${frame.kind === 'case' ? 'flex items-stretch' : ''} ${className}`} style={style}>
      {frame.kind === 'case' ? <><RackEar /><div className="relative min-w-0 flex-1">{face}</div><RackEar /></> : face}
    </div>
  )
}
