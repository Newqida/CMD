'use client'

// /architecture — живая схема «как запрос доходит до сервиса» (переделана 2026-10-11 из статичных Mermaid-диаграмм,
// которые устарели: aggregator, CI/CD). Для каждого публичного сайта — цепочка звеньев с реальным статусом:
//   Браузер → Cloudflare → роутер→ файрвол (iptables + fail2ban на шлюз) → nginx на шлюз → сервис.
// Источники: normal.hardware (ping роутера), slow.gateway (nginx up, запросы за 24 ч по доменам),
// normal.guests (запущен ли гость), normal.probes (проба blackbox по домену), normal.targets (цели Prometheus).
// Список доменов собирается сам: записи DNS из Cloudflare (slow.dnsNames) + домены своих зон, которые за сутки видел nginx,
// + site.json → services. site.json нужен только чтобы сказать, куда домен ведёт (гость, хост, статика).

import InfoHint from '@/components/InfoHint'
import { type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { MonitorSmartphone, Cloud, Router, Shield, ShieldCheck, Server, Box, FileText, ExternalLink, BarChart3, HelpCircle } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import DataStatus from '@/components/DataStatus'
import ScaleToFit from '@/components/ScaleToFit'
import { useInventory } from '@/hooks/useInventory'
import type { ServiceInventory as PublicService } from '@/lib/inventory'
import type { HardwareSnapshot } from '@/lib/collect/collectors/hardware'
import type { GatewaySnapshot, ProbesSnapshot } from '@/lib/collect/collectors/monitoring'

type State = 'ok' | 'bad' | 'off' | 'na'

const TONE: Record<State, { text: string; border: string; dot: string }> = {
  ok: { text: 'text-accent', border: 'border-accent/40', dot: 'bg-accent' },
  bad: { text: 'text-red-400', border: 'border-red-400/60', dot: 'bg-red-400' },
  off: { text: 'text-text-muted', border: 'border-border', dot: 'bg-text-muted/40' },
  na: { text: 'text-text-muted', border: 'border-border/60', dot: 'bg-text-muted/30' },
}

function Hop({ icon, title, sub, state, href }: { icon: ReactNode; title: string; sub?: string; state: State; href?: string }) {
  const tone = TONE[state]
  const body = (
    <div className={`flex items-center gap-2 rounded-lg border ${tone.border} bg-background/50 px-2.5 py-1.5 min-w-0 transition-colors ${href ? 'hover:border-accent/70' : ''}`}>
      <span className={tone.text}>{icon}</span>
      <div className="min-w-0">
        <div className="text-[0.75rem] text-text-primary truncate">{title}</div>
        {sub && <div className="text-[0.6875rem] font-mono text-text-muted truncate">{sub}</div>}
      </div>
      <span className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot} ${state === 'ok' ? 'hw-led-activity' : state === 'bad' ? 'hw-led-fault' : ''}`} style={{ animationDuration: '2.4s' }} />
    </div>
  )
  return href ? <a href={href} className="min-w-0 flex-1">{body}</a> : <div className="min-w-0 flex-1">{body}</div>
}

function Link({ live, broken }: { live: boolean; broken: boolean }) {
  return <span className={`h-[2px] w-5 md:w-8 shrink-0 ${broken ? 'bg-red-400/60' : live ? 'hw-link' : 'bg-border'}`} />
}

export default function ArchitectureView() {
  const t = useTranslations('architecture')
  const inv = useInventory()
  const described = inv?.services ?? []
  const gwVmid = inv?.gateway.vmid || null
  const gwLabel = gwVmid ? `CT ${gwVmid}` : ''
  const stack = inv?.stack ?? {}
  const ct = (id?: number) => (id ? `CT ${id}` : '')
  const link = (id?: number | null) => (id ? `/infrastructure/${id}` : undefined)
  const hwS = useAggEntry<HardwareSnapshot>('normal.hardware')
  const hw = hwS.data && 'net' in hwS.data ? hwS.data : null
  const gwD = useAggEntry<GatewaySnapshot>('slow.gateway').data
  const gw = gwD && 'nginx' in gwD ? gwD : null
  const guestsD = useAggEntry<{ vmid: number; name: string; status: string }[]>('normal.guests').data
  const guests = Array.isArray(guestsD) ? guestsD : []
  const prD = useAggEntry<ProbesSnapshot>('normal.probes').data
  const probes = prD && 'probes' in prD ? prD.probes : []
  const tgD = useAggEntry<{ total: number; up: number }>('normal.targets').data
  const dnsD = useAggEntry<{ name: string; type: string; proxied: boolean }[]>('slow.dnsNames').data
  const dns = Array.isArray(dnsD) ? dnsD : []

  // домены: сначала описанные в site.json (в их порядке), затем найденные в DNS и в журнале nginx
  const isHost = (h: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h) && !/^[0-9.]+$/.test(h)
  const seen = new Set(described.map(s => s.domain.toLowerCase()))
  const found: PublicService[] = []
  // Из журнала nginx берём только имена в своих зонах. Заголовок Host присылает клиент, и сканеры подставляют туда
  // чужие домены — такие запросы попадают в журнал, но к площадке отношения не имеют.
  const own = [...described.map(s => s.domain.toLowerCase()), ...dns.map(d => d.name)]
  const zones = new Set(own.flatMap(n => { const rest = n.split('.').slice(1).join('.'); return rest.includes('.') ? [n, rest] : [n] }))
  const inOwnZone = (h: string) => Array.from(zones).some(z => h === z || h.endsWith(`.${z}`))
  const fromNginx = (gw?.last24h.byVhost.map(v => v.vhost.toLowerCase()) ?? []).filter(inOwnZone)
  for (const name of [...dns.map(d => d.name), ...fromNginx]) {
    if (!isHost(name) || seen.has(name)) continue
    // запись «только DNS» без единого запроса через nginx — не сайт (например, игровой сервер): в схему пути не берём
    const rec = dns.find(d => d.name === name)
    if (rec && !rec.proxied && !gw?.last24h.byVhost.some(v => v.vhost.toLowerCase() === name && v.requests > 0)) continue
    seen.add(name)
    found.push({ domain: name, title: name, backend: { kind: 'unknown' } })
  }
  const services = [...described, ...found]
  const dnsOf = (domain: string) => dns.find(d => d.name === domain.toLowerCase())

  const hub = hw?.net.find(d => d.kind === 'router')
  const hubState: State = hub?.ok == null ? 'na' : hub.ok ? 'ok' : 'bad'
  const nginxState: State = !gw ? 'na' : gw.nginx.up ? 'ok' : 'bad'
  const probeOf = (domain: string) => probes.find(p => p.target.replace(/^https?:\/\//, '').split('/')[0] === domain)
  const reqOf = (domain: string) => gw?.last24h.byVhost.find(v => v.vhost === domain)?.requests ?? null

  const backend = (s: PublicService): { state: State; title: string; sub: string; icon: ReactNode; href?: string } => {
    const p = probeOf(s.domain)
    if (s.backend.kind === 'guest') {
      const vmid = s.backend.vmid
      const g = guests.find(x => x.vmid === vmid)
      const running = g?.status === 'running'
      return {
        state: !g ? 'na' : !running ? 'off' : p && !p.ok ? 'bad' : 'ok',
        title: `${s.title} · ${g?.name ?? `CT ${vmid}`}`,
        sub: `CT ${vmid} :${s.backend.port}${g && !running ? ` · ${t('stopped')}` : ''}`,
        icon: <Box size={14} />, href: `/infrastructure/${vmid}`,
      }
    }
    if (s.backend.kind === 'host') {
      return { state: p ? (p.ok ? 'ok' : 'bad') : 'na', title: s.title, sub: `${t('host')} :${s.backend.port}`, icon: <Server size={14} />, href: '/infrastructure' }
    }
    if (s.backend.kind === 'unknown') {
      // куда ведёт — не описано: судим по пробе, а без неё — по тому, были ли запросы за сутки
      const req = reqOf(s.domain)
      return { state: p ? (p.ok ? 'ok' : 'bad') : req ? 'ok' : 'na', title: t('unknownBackend'), sub: t('unknownSub'), icon: <HelpCircle size={14} />, href: '/site' }
    }
    return { state: p ? (p.ok ? 'ok' : 'bad') : nginxState, title: s.title, sub: t('static'), icon: <FileText size={14} /> }
  }

  return (
    <div className="space-y-4">
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
          <InfoHint text={`${t('subtitle')} ${t('note')}`} />
          <span className="ml-auto"><DataStatus status={hwS} compact /></span>
        </div>
        <div className="mb-3" />

        <ScaleToFit width={1040} minScale={0.6}>
        <div className="space-y-2.5">
          {services.map(s => {
            const b = backend(s)
            const p = probeOf(s.domain)
            const req = reqOf(s.domain)
            const pathOk = hubState !== 'bad' && nginxState !== 'bad'
            const live = pathOk && b.state === 'ok'
            return (
              <div key={s.domain} className="rounded-lg border border-border/60 bg-background/30 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2">
                  <a href={`https://${s.domain}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-sm font-medium text-text-primary hover:text-accent">
                    {s.domain}<ExternalLink size={11} className="text-text-muted" />
                  </a>
                  <span className="ml-auto flex flex-wrap items-center gap-3 text-[0.6875rem] font-mono text-text-muted">
                    {req !== null && <span>{t('req24', { n: req.toLocaleString() })}</span>}
                    {p?.durationSec != null && <span>{Math.round(p.durationSec * 1000)} ms</span>}
                    {p?.sslDaysLeft != null && <span className={p.sslDaysLeft < 21 ? 'text-yellow-400' : ''}>SSL {p.sslDaysLeft} d</span>}
                    {p?.avail24h != null && <span className={p.avail24h < 0.99 ? 'text-red-400' : ''}>{t('avail', { p: (p.avail24h * 100).toFixed(p.avail24h === 1 ? 0 : 2) })}</span>}
                    {!p && <span>{t('noProbe')}</span>}
                  </span>
                </div>
                <div className="flex items-center gap-0 overflow-x-auto">
                  <Hop icon={<MonitorSmartphone size={14} />} title={t('browser')} state="na" />
                  <Link live={live} broken={false} />
                  <Hop icon={<Cloud size={14} />} title={dnsOf(s.domain) || dns.length === 0 ? 'Cloudflare' : 'DNS'} sub={dnsOf(s.domain) ? (dnsOf(s.domain)!.proxied ? t('cfProxied') : t('cfDnsOnly')) : dns.length === 0 ? t('cfSub') : t('dnsOther')} state="na" />
                  <Link live={live} broken={hubState === 'bad'} />
                  <Hop icon={<Router size={14} />} title={hub?.name ?? t('router')} sub={hub?.rttMs != null ? `:443 · ${hub.rttMs} ms` : ':443'} state={hubState} />
                  <Link live={live} broken={false} />
                  <Hop icon={<ShieldCheck size={14} />} title={t('firewall')} sub={gw ? t('fwSub', { n: gw.fail2ban.bannedNow }) : 'iptables'} state={!gw ? 'na' : gw.fail2ban.up ? 'ok' : 'bad'} href="/network?tab=firewall" />
                  <Link live={live} broken={nginxState === 'bad'} />
                  <Hop icon={<Shield size={14} />} title={t('nginx')} sub={gw ? `${gwLabel} · ${gw.nginx.reqPerSec.toFixed(1)} req/s` : gwLabel} state={nginxState} href={link(gwVmid)} />
                  <Link live={live} broken={b.state === 'bad'} />
                  <Hop icon={b.icon} title={b.title} sub={b.sub} state={b.state} href={b.href} />
                </div>
              </div>
            )
          })}
        </div>
        </ScaleToFit>
      </div>

      {/* откуда CMD берёт данные: напрямую из Prometheus и Loki; Grafana — отдельная ветка, не звено цепочки */}
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="text-text-muted text-sm font-medium uppercase tracking-wide mb-3 flex items-center gap-2">{t('pipelineTitle')}<InfoHint text={t('pipelineNote')} /></div>
        <div className="flex items-center gap-0 overflow-x-auto">
          <Hop icon={<Server size={14} />} title={t('exporters')} sub={tgD && 'total' in tgD ? t('targets', { up: tgD.up, total: tgD.total }) : '—'} state={tgD && 'total' in tgD ? (tgD.up === tgD.total ? 'ok' : 'bad') : 'na'} />
          <Link live broken={false} />
          <Hop icon={<Box size={14} />} title="Prometheus + Loki" sub={ct(stack.prometheusVmid)} state={tgD ? 'ok' : 'na'} href={link(stack.prometheusVmid)} />
          <Link live broken={false} />
          <div className="min-w-0 flex-1 flex flex-col gap-2">
            <div className="flex"><Hop icon={<Box size={14} />} title="CMD" sub={[ct(stack.cmdVmid), t('direct')].filter(Boolean).join(' · ')} state="ok" href={link(stack.cmdVmid)} /></div>
            <div className="flex"><Hop icon={<BarChart3 size={14} />} title="Grafana" sub={[ct(stack.grafanaVmid), t('grafanaSub')].filter(Boolean).join(' · ')} state={guests.find(g => g.vmid === stack.grafanaVmid)?.status === 'running' ? 'ok' : 'na'} href={link(stack.grafanaVmid)} /></div>
          </div>
        </div>
      </div>
    </div>
  )
}
