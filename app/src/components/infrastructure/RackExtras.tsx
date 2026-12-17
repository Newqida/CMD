'use client'
// Pieces shared by both views of the hardware diagram (scheme and detailed): the chips in a device caption,
// the row of fans inside the server and the legend of disk roles.
import { useTranslations } from 'next-intl'
import { Fan, Thermometer } from 'lucide-react'
import type { HwServer, HwShelf, HwSwitch } from '@/lib/collect/collectors/hardware'
import { type Health, type Hover, Chip, HEALTH_TEXT, PanelLabel, ROLE_COLOR, Row, TipBody, spinStyle } from './HardwareRackParts'

export function SwitchChip({ sw }: { sw: HwSwitch }) {
  const t = useTranslations('infrastructure.hw')
  return <Chip tone={sw.up ? 'text-accent' : sw.up === false ? 'text-red-400' : undefined}>{t('portsUp')}: {sw.ports.filter(p => p.up).length} / {sw.ports.length}</Chip>
}

/** RAID volume state — a chip only for a volume that is not optimal or rebuilding */
export function RaidChips({ srv }: { srv: HwServer }) {
  const t = useTranslations('infrastructure.hw')
  const rebuilding = srv.bays.find(b => b.disk?.raidState === 'rebuild')?.disk
  return <>{srv.raid.filter(v => v.state !== 'optimal' || rebuilding).map(v => (
    <Chip key={v.vd} tone={v.state === 'optimal' ? 'text-accent' : v.state === 'offline' ? 'text-red-400' : 'text-yellow-400'}>
      {t('raidLabel', { level: v.level })}: {t.has(`raidVd.${v.state}`) ? t(`raidVd.${v.state}`) : v.state}{rebuilding ? ` · ${t('raidRebuild', { p: rebuilding.rebuildPct ?? 0 })}` : ''}
    </Chip>
  ))}</>
}

/** pool state and the hottest shelf sensor (tooltip lists all sensors) */
export function ShelfChips({ shelf, hover }: { shelf: HwShelf; hover: Hover }) {
  const t = useTranslations('infrastructure.hw')
  const poolOk = shelf.pool.state === 'online'
  const tempH: Health = (shelf.maxTempC ?? 0) >= 60 ? 'bad' : (shelf.maxTempC ?? 0) >= 50 ? 'warn' : 'ok'
  return (
    <>
      <Chip tone={poolOk ? 'text-accent' : 'text-red-400'}>{t('pool')}: {(shelf.pool.state ?? '?').toUpperCase()}</Chip>
      <span {...hover(<TipBody title={t('temps')} health={tempH} healthLabel={t(tempH)}>
        {shelf.temps.map(s => <Row key={s.sensor} k={s.sensor.replace(/\[(\d+)\]/g, ' $1').replace(/-/g, ' ')} v={`${s.celsius} °C`} />)}
      </TipBody>)}>
        <Chip tone={HEALTH_TEXT[tempH]}><Thermometer size={10} />{t('maxTemp')} {shelf.maxTempC ?? '—'} °C</Chip>
      </span>
    </>
  )
}

/** the fan modules inside the server (each with rotors A/B), standing behind the drive cage */
export function InsideFans({ srv, modules, hover, className = 'mx-7' }: { srv: HwServer; modules: number; hover: Hover; className?: string }) {
  const t = useTranslations('infrastructure.hw')
  if (modules <= 0) return null
  return (
    <div className={`${className} mt-1.5 rounded-sm border border-dashed border-border/60 bg-black/20 px-2 py-1.5 flex items-center gap-3`}>
      <PanelLabel>{t('inside')}</PanelLabel>
      <div className="flex-1 grid gap-2" style={{ gridTemplateColumns: `repeat(${modules}, minmax(0, 1fr))` }}>
        {Array.from({ length: modules }, (_, m) => m).map(m => (
          <div key={m} className="flex items-center justify-center gap-1 rounded-sm bg-hw-panel border border-hw-edge-dim py-1">
            {srv.fans.filter(f => f.name.startsWith(String(m + 1))).map(f => (
              <span key={f.name} {...hover(<TipBody title={t('fan', { n: f.name })} health={f.ok ? 'ok' : 'bad'} healthLabel={t(f.ok ? 'ok' : 'bad')}><Row k="RPM" v={t('rpm', { v: f.rpm.toLocaleString() })} /></TipBody>)} className="cursor-default">
                <Fan size={16} className={`hw-fan ${f.ok ? (f.rpm > 9000 ? 'text-yellow-400' : 'text-accent/80') : 'text-red-400'}`} style={f.rpm > 0 ? spinStyle(f.rpm) : { animation: 'none' }} />
              </span>
            ))}
            <span className="text-[8px] font-mono text-text-muted ml-0.5">{m + 1}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function RoleLegend({ className = 'px-7' }: { className?: string }) {
  const t = useTranslations('infrastructure.hw')
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5 ${className}`}>
      {(['raidz', 'special', 'l2arc', 'system'] as const).map(k => (
        <span key={k} className="flex items-center gap-1.5 text-[0.625rem] text-text-muted"><span className="h-[5px] w-3 rounded-xs" style={{ background: ROLE_COLOR[k] }} />{t(`role.${k}`)}</span>
      ))}
    </div>
  )
}
