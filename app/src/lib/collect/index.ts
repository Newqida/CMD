// Планировщик коллекторов — бывший aggregator (collectors/index.ts), теперь
// внутри cc-app. Стартует один раз из src/instrumentation.ts (Node runtime).
//
// Cadence (как было на aggregator):
//   fast   5s  — CPU / bandwidth (Prometheus)
//   normal 15s — Proxmox API + Prometheus (guests, storages, zfs, kpi, alerts…)
//   ipmi   30s — температура/вентиляторы (теперь из Prometheus ipmi_exporter)
//   slow   30s — Cloudflare / ZeroTier / snapshot / hostTemps / power / gateway / security
//   Правило: ни один сборщик не обновляется реже раза в 30 секунд.

import { put } from './store'
import { withRetry } from './withRetry'
import { collectVms, collectBandwidth, collectCpuCores } from './collectors/fast'
import {
  collectGuests, collectZfs, collectAlerts, collectZfsMonitor, collectTargets,
  collectCpuInstances, collectBackups, collectHostStatus, collectNetIo, collectAlertsFull, collectKpi,
  collectStorages, collectCustomTiles,
} from './collectors/normal'
import { collectSnapshotAge } from './collectors/slow'
import { collectHardware } from './collectors/hardware'
import { logger } from '@/lib/logger'
import { observeCollector } from '@/lib/metrics'
import { moduleOn, prometheusConfigured, type ModuleName } from '@/lib/inventory'

import type { CollectorLevel } from '@/modules/server/types'
import { MODULE_COLLECTORS } from '@/modules/server'

interface Collector {
  name: string
  level: CollectorLevel
  storeKey: string
  run: () => Promise<unknown>
  intervalMs?: number   // свой интервал вместо интервала уровня
  module?: ModuleName   // site.json → modules: выключен — коллектор не опрашивается
}

// Эти коллекторы берут данные из Proxmox API / внешних сервисов и работают без Prometheus («уровень 0»).
// Остальным нужен Prometheus: если его адрес не задан, они не опрашиваются.
const NO_PROMETHEUS = new Set(['guests', 'storages', 'backups', 'host-status', 'cloudflare', 'dns-names', 'zerotier', 'snapshot-age'])


const INTERVALS: Record<CollectorLevel, number> = {
  fast: Number(process.env.FAST_INTERVAL_MS ?? 5_000),
  normal: Number(process.env.NORMAL_INTERVAL_MS ?? 15_000),
  ipmi: Number(process.env.IPMI_INTERVAL_MS ?? 30_000),
  slow: Number(process.env.SLOW_INTERVAL_MS ?? 30_000),
}

// Общие сборщики — работают на любой площадке. Сборщики модулей лежат в src/modules/server/<модуль>.ts.
const CORE: Collector[] = [
  { name: 'vms-cpu', level: 'fast', storeKey: 'fast.cpu', run: collectVms },
  { name: 'bandwidth', level: 'fast', storeKey: 'fast.bandwidth', run: collectBandwidth },
  { name: 'cpu-cores', level: 'fast', storeKey: 'fast.cpuCores', run: collectCpuCores },
  { name: 'guests', level: 'normal', storeKey: 'normal.guests', run: collectGuests },
  { name: 'storages', level: 'normal', storeKey: 'normal.storages', run: collectStorages },
  { name: 'zfs', level: 'normal', storeKey: 'normal.zfs', run: collectZfs },
  { name: 'zfs-monitor', level: 'normal', storeKey: 'normal.zfsMonitor', run: collectZfsMonitor },
  { name: 'targets', level: 'normal', storeKey: 'normal.targets', run: collectTargets },
  { name: 'cpu-instances', level: 'normal', storeKey: 'normal.cpuInstances', run: collectCpuInstances },
  { name: 'backups', level: 'normal', storeKey: 'normal.backups', run: collectBackups },
  { name: 'host-status', level: 'normal', storeKey: 'normal.hostStatus', run: collectHostStatus },
  { name: 'net-io', level: 'normal', storeKey: 'normal.netIo', run: collectNetIo },
  { name: 'custom-tiles', level: 'normal', storeKey: 'normal.customTiles', run: collectCustomTiles },
  { name: 'kpi', level: 'normal', storeKey: 'normal.kpi', run: collectKpi },
  { name: 'alerts', level: 'normal', storeKey: 'normal.alerts', run: collectAlerts },
  { name: 'alerts-full', level: 'normal', storeKey: 'normal.alertsFull', run: collectAlertsFull },
  { name: 'snapshot-age', level: 'slow', storeKey: 'slow.snapshot', run: collectSnapshotAge },
  // Физическое железо для схемы на /infrastructure (сервер, полка, свитч; модули enclosure и switch проверяет сам)
  { name: 'hardware', level: 'normal', storeKey: 'normal.hardware', run: collectHardware },
]

export const collectors: Collector[] = [...CORE, ...MODULE_COLLECTORS]

const STARTED = '__cmd_collectors_started__'

export function startCollectors(): void {
  const g = globalThis as unknown as Record<string, boolean>
  if (g[STARTED]) return
  g[STARTED] = true

  for (const c of collectors) {
    const tick = async () => {
      // модуль выключен в site.json — не опрашиваем (проверка на каждом тике: включение подхватится без перезапуска)
      if ((c.module && !moduleOn(c.module)) || (!NO_PROMETHEUS.has(c.name) && !prometheusConfigured())) {
        put(c.storeKey, { disabled: true }, false)
        return
      }
      const t0 = process.hrtime.bigint()
      try {
        const data = await withRetry(() => c.run(), { retries: 2, timeoutMs: 10_000 })
        put(c.storeKey, data, false)
        observeCollector(c.name, 'ok', Number(process.hrtime.bigint() - t0) / 1e9)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        logger.warn({ audit: 'collector', collector: c.name, err: msg }, 'collector failed, marking stale')
        put(c.storeKey, { error: msg }, true)
        observeCollector(c.name, 'error', Number(process.hrtime.bigint() - t0) / 1e9)
      }
    }
    void tick()
    setInterval(tick, c.intervalMs ?? INTERVALS[c.level]).unref()
  }
  logger.info({ audit: 'collector', count: collectors.length, intervals: INTERVALS }, 'collectors started (in-process)')
}
