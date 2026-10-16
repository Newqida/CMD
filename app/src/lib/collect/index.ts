// Collector scheduler inside cc-app.
// Started once from src/instrumentation.ts (Node runtime).
//
// Cadence:
//   fast   5s  — CPU / bandwidth (Prometheus)
//   normal 15s — Proxmox API + Prometheus (guests, storages, zfs, kpi, alerts…)
//   ipmi   30s — temperatures/fans (from Prometheus ipmi_exporter)
//   slow   30s — Cloudflare / ZeroTier / snapshot / hostTemps / power / gateway / security
//   Rule: no collector refreshes less often than every 30 seconds.

import { put } from './store'
import { withRetry } from './withRetry'
import { collectVms, collectBandwidth, collectCpuCores } from './collectors/fast'
import {
  collectGuests, collectAlerts, collectPoolIo, collectTargets,
  collectBackups, collectHostStatus, collectNetIo, collectAlertsFull, collectKpi,
  collectStorages, collectCustomTiles, collectTasks, collectGuestRrd, collectServers,
} from './collectors/normal'
import { collectSnapshotAge } from './collectors/slow'
import { collectHardware } from './collectors/hardware'
import { collectStorageLayout } from './storageLayout'
import { collectGatewayBase } from './collectors/gatewayBase'
import { evaluateRules } from '@/lib/alertRules'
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
  intervalMs?: number   // own interval instead of the level interval
  module?: ModuleName   // site.json → modules: disabled — the collector is not polled
}

// These collectors take data from the Proxmox API / external services and work without Prometheus ("level 0").
// The others need Prometheus: if its address is not set, they are not polled.
const NO_PROMETHEUS = new Set(['servers', 'storage-layout', 'guests', 'guest-rrd', 'storages', 'tasks', 'backups', 'host-status', 'cloudflare', 'dns-names', 'zerotier', 'snapshot-age'])


const INTERVALS: Record<CollectorLevel, number> = {
  fast: Number(process.env.FAST_INTERVAL_MS ?? 5_000),
  normal: Number(process.env.NORMAL_INTERVAL_MS ?? 15_000),
  ipmi: Number(process.env.IPMI_INTERVAL_MS ?? 30_000),
  slow: Number(process.env.SLOW_INTERVAL_MS ?? 30_000),
}

// Core collectors — work on any site. Module collectors live in src/modules/server/<module>.ts.
const CORE: Collector[] = [
  { name: 'vms-cpu', level: 'fast', storeKey: 'fast.cpu', run: collectVms },
  { name: 'bandwidth', level: 'fast', storeKey: 'fast.bandwidth', run: collectBandwidth },
  { name: 'cpu-cores', level: 'fast', storeKey: 'fast.cpuCores', run: collectCpuCores },
  { name: 'guests', level: 'normal', storeKey: 'normal.guests', run: collectGuests },
  { name: 'storages', level: 'normal', storeKey: 'normal.storages', run: collectStorages },
  { name: 'servers', level: 'normal', storeKey: 'normal.servers', run: collectServers },
  { name: 'tasks', level: 'normal', storeKey: 'normal.tasks', run: collectTasks },
  { name: 'guest-rrd', level: 'slow', storeKey: 'slow.guestRrd', run: collectGuestRrd },
  { name: 'storage-layout', level: 'normal', storeKey: 'normal.storageLayout', run: collectStorageLayout },
  { name: 'pool-io', level: 'normal', storeKey: 'normal.poolIo', run: collectPoolIo },
  // the gateway whatever it runs: node_exporter basics + which proxy / protection / VPN tools are found
  { name: 'gateway-base', level: 'normal', storeKey: 'normal.gatewayBase', run: collectGatewayBase },
  { name: 'targets', level: 'normal', storeKey: 'normal.targets', run: collectTargets },
  { name: 'backups', level: 'normal', storeKey: 'normal.backups', run: collectBackups },
  { name: 'host-status', level: 'normal', storeKey: 'normal.hostStatus', run: collectHostStatus },
  { name: 'net-io', level: 'normal', storeKey: 'normal.netIo', run: collectNetIo },
  { name: 'custom-tiles', level: 'normal', storeKey: 'normal.customTiles', run: collectCustomTiles },
  { name: 'kpi', level: 'normal', storeKey: 'normal.kpi', run: collectKpi },
  { name: 'alerts', level: 'normal', storeKey: 'normal.alerts', run: collectAlerts },
  { name: 'alerts-full', level: 'normal', storeKey: 'normal.alertsFull', run: collectAlertsFull },
  // CMD's own alert rules (Events → Alerts): PromQL against Prometheus, the state lives in process memory
  { name: 'cmd-alerts', level: 'normal', storeKey: 'normal.cmdAlerts', run: evaluateRules },
  { name: 'snapshot-age', level: 'slow', storeKey: 'slow.snapshot', run: collectSnapshotAge },
  // Physical hardware for the diagram on /infrastructure (server, shelf, switch; checks the enclosure and switch modules itself)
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
      // module disabled in site.json — do not poll (checked on every tick: enabling it is picked up without a restart)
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
