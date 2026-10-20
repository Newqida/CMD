'use client'

// Network → Map: the whole network as a graph from the inventory, switch ports and Proxmox (/api/netmap).
// Drag a node to move it (editors; the place is remembered for everyone), click to open its page.
// Solid lines are known links (cable, switch port, CT/VM on its host), dashed — assumed ones.
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Globe, Cloud, Shield, Router, Network, Wifi, Server, HardDrive, Monitor, Box, Laptop, CircleHelp, RotateCcw, type LucideIcon } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import type { NetMap, MapNode, NodeKind } from '@/lib/netmap'

const ICON: Record<NodeKind, LucideIcon> = { internet: Globe, cloud: Cloud, vpn: Shield, router: Router, switch: Network, ap: Wifi, server: Server, storage: HardDrive, pc: Laptop, other: CircleHelp, ct: Box, vm: Monitor }
const NODE_W = 150
const NODE_H = 40
const DOT: Record<MapNode['state'], string> = { ok: 'rgb(var(--c-ok))', bad: 'rgb(var(--c-bad))', idle: 'rgb(var(--text-muted))', na: 'transparent' }
// a press that moved less than this is a click, not a drag
const CLICK_PX = 4

export default function MapTab() {
  const t = useTranslations('netmap')
  const router = useRouter()
  const { data: session } = useSession()
  const role = (session?.user as { role?: string } | undefined)?.role
  const canEdit = role === 'admin' || role === 'editor'
  const [map, setMap] = useState<NetMap | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null)

  const load = async () => {
    try {
      const r = await fetch('/api/netmap', { cache: 'no-store' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      setMap(await r.json()); setErr(null)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }
  useEffect(() => { queueMicrotask(() => { void load() }) }, [])

  const toSvg = (e: React.PointerEvent) => {
    const svg = svgRef.current!
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY
    return pt.matrixTransform(svg.getScreenCTM()!.inverse())
  }
  const onDown = (n: MapNode) => (e: React.PointerEvent) => {
    const p = toSvg(e)
    drag.current = { id: n.id, dx: p.x - n.x, dy: p.y - n.y, sx: p.x, sy: p.y, moved: false }
    ;(e.target as Element).setPointerCapture(e.pointerId)
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !map || !canEdit) return
    const p = toSvg(e)
    if (!d.moved && Math.hypot(p.x - d.sx, p.y - d.sy) < CLICK_PX) return
    d.moved = true
    setMap({ ...map, nodes: map.nodes.map(n => (n.id === d.id ? { ...n, x: Math.max(0, p.x - d.dx), y: Math.max(0, p.y - d.dy) } : n)) })
  }
  const onUp = (n: MapNode) => async () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (!d.moved) { if (n.href) router.push(n.href); return }
    const moved = map?.nodes.find(x => x.id === d.id)
    if (!moved) return
    const r = await fetch('/api/netmap', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ positions: [{ id: moved.id, x: moved.x, y: moved.y }] }) })
    if (!r.ok) setErr(t('saveFailed'))
  }
  const reset = async () => {
    if (!confirm(t('resetConfirm'))) return
    await fetch('/api/netmap', { method: 'DELETE' })
    await load()
  }

  if (err && !map) return <p className="text-body text-red-400">{err}</p>
  if (!map) return <p className="text-xs text-text-muted">{t('loading')}</p>

  const byId = new Map(map.nodes.map(n => [n.id, n]))
  const near = (id: string) => hover !== null && (id === hover || map.links.some(l => (l.a === hover && l.b === id) || (l.b === hover && l.a === id)))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-medium text-text-primary flex items-center gap-1.5">{t('title')} <InfoHint text={t('hint')} /></h2>
        <span className="flex items-center gap-3 text-xs text-text-muted">
          <span className="flex items-center gap-1.5"><span className="w-5 border-t border-text-muted" />{t('known')}</span>
          <span className="flex items-center gap-1.5"><span className="w-5 border-t border-dashed border-text-muted" />{t('assumed')}</span>
        </span>
        {err && <span className="text-xs text-red-400">{err}</span>}
        {canEdit && (
          <button type="button" onClick={() => void reset()} className="ml-auto inline-flex items-center gap-1.5 rounded-sm border border-border px-2.5 py-1 text-xs text-text-muted hover:text-text-primary">
            <RotateCcw size={12} /> {t('reset')}
          </button>
        )}
      </div>
      <div className="bg-surface border border-border rounded-xl overflow-auto">
        <svg ref={svgRef} viewBox={`0 0 ${map.width} ${map.height}`} width={map.width} height={map.height} className="block select-none touch-none" onPointerMove={onMove} role="img" aria-label={t('title')}>
          {map.links.map(l => {
            const a = byId.get(l.a), b = byId.get(l.b)
            if (!a || !b) return null
            const lit = hover !== null && (l.a === hover || l.b === hover)
            return (
              <g key={`${l.a}-${l.b}`}>
                <line x1={a.x + NODE_W / 2} y1={a.y + NODE_H / 2} x2={b.x + NODE_W / 2} y2={b.y + NODE_H / 2}
                  stroke={lit ? 'rgb(var(--accent))' : 'rgb(var(--text-muted))'} strokeOpacity={hover && !lit ? 0.2 : 0.6}
                  strokeWidth={lit ? 2 : 1.25} strokeDasharray={l.kind === 'assumed' ? '5 5' : l.kind === 'virtual' ? '2 3' : undefined} />
                {lit && l.label && <text x={(a.x + b.x) / 2 + NODE_W / 2} y={(a.y + b.y) / 2 + NODE_H / 2 - 4} textAnchor="middle" fontSize={11} fill="rgb(var(--text-muted))">{l.label}</text>}
              </g>
            )
          })}
          {map.nodes.map(n => {
            const Icon = ICON[n.kind]
            const dim = hover !== null && !near(n.id)
            return (
              <g key={n.id} transform={`translate(${n.x} ${n.y})`} opacity={dim ? 0.35 : 1}
                onPointerDown={onDown(n)} onPointerUp={onUp(n)} onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover(null)}
                className={canEdit ? 'cursor-grab active:cursor-grabbing' : n.href ? 'cursor-pointer' : ''}>
                <title>{[n.label, n.sub].filter(Boolean).join(' · ')}</title>
                <rect width={NODE_W} height={NODE_H} rx={10} fill="rgb(var(--bg))" stroke={hover === n.id ? 'rgb(var(--accent))' : 'rgb(var(--border))'} />
                <foreignObject x={8} y={0} width={NODE_W - 16} height={NODE_H}>
                  <div className="h-full flex items-center gap-2 text-xs">
                    <Icon size={14} className="shrink-0 text-text-muted" />
                    <span className="min-w-0 leading-tight">
                      <span className="block truncate text-text-primary">{n.label}</span>
                      {n.sub && <span className="block truncate text-text-muted text-[11px]">{n.sub}</span>}
                    </span>
                  </div>
                </foreignObject>
                {n.state !== 'na' && <circle cx={NODE_W - 7} cy={7} r={3.5} fill={DOT[n.state]} />}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
