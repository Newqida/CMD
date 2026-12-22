// Collector scheduler inside cc-app.
// Started once from src/instrumentation.ts (Node runtime).
//
// Cadence:
//   fast   5s  — CPU / bandwidth (Prometheus)
//   normal 5s  — Proxmox API + Prometheus (guests, storages, kpi…); what asks a lot or changes rarely has 15s of its own
//   ipmi   5s  — temperatures, fans, power (from Prometheus ipmi_exporter)
//   slow   30s — Cloudflare / ZeroTier / snapshot / gateway / security
//   Rule: no collector refreshes less often than every 30 seconds.

import { put, putFailure } from './store'
import { withRetry } from './withRetry'
import { collectVms, collectBandwidth, collectCpuCores } from './collectors/fast'
import {
  collectGuests, collectPoolIo, collectTargets,
  collectBackups, collectHostStatus, collectNetIo, collectAlertsFull, collectKpi,
  collectStorages, collectCustomTiles, collectTasks, collectGuestRrd, collectServers,
} from './collectors/normal'
import { collectSnapshotAge } from './collectors/slow'
import { collectHardware } from './collectors/hardware'
import { collectStorageLayout } from './storageLayout'
import { collectGatewayBase } from './collectors/gatewayBase'
import { evaluateRules } from '@/lib/alertRules'
import { pingsItself, pingTick } from '@/lib/pinger'
import { backupTick } from '@/lib/backupPlans'
import { registryTick } from '@/lib/registry/discovery'
import { logger } from '@/lib/logger'
import { observeCollector, observeCollectorSkipped } from '@/lib/metrics'
import { alertmanagerConfigured } from '@/lib/alertmanager'
import { moduleOn, prometheusConfigured, type ModuleName } from '@/lib/inventory'
import { refreshEndpoints } from './endpoints'

import type { CollectorLevel } from '@/modules/types'
import { MODULE_COLLECTORS } from '@/modules'

interface Collector {
  name: string
  level: CollectorLevel
  storeKey: string
  run: () => Promise<unknown>
  intervalMs?: number   // own interval instead of the level interval
  module?: ModuleName   // site.json → modules: disabled — the collector is not polled
  // the source this collector reads is set up at all; false — not polled, exactly like a disabled module
  needs?: () => boolean
  needsPrometheus?: boolean   // module collectors: from module.json; core: NO_PROMETHEUS
}

// Core collectors that take data from the Proxmox API / the disk and work without Prometheus ("level 0").
// The others need Prometheus: if its address is not set, they are not polled. Module collectors say it in
// their module.json (needsPrometheus).
const NO_PROMETHEUS = new Set(['servers', 'storage-layout', 'guests', 'guest-rrd', 'storages', 'tasks', 'backups', 'backup-plans', 'host-status', 'snapshot-age', 'registry', 'pings'])


const INTERVALS: Record<CollectorLevel, number> = {
  fast: Number(process.env.FAST_INTERVAL_MS ?? 5_000),
  normal: Number(process.env.NORMAL_INTERVAL_MS ?? 5_000),
  ipmi: Number(process.env.IPMI_INTERVAL_MS ?? 5_000),
  slow: Number(process.env.SLOW_INTERVAL_MS ?? 30_000),
}

const UNHURRIED = 15_000

// Core collectors — work on any site. Module collectors live in src/modules/<id>/collect.ts.
const CORE: Collector[] = [
  { name: 'vms-cpu', level: 'fast', storeKey: 'fast.cpu', run: collectVms },
  { name: 'bandwidth', level: 'fast', storeKey: 'fast.bandwidth', run: collectBandwidth },
  { name: 'cpu-cores', level: 'fast', storeKey: 'fast.cpuCores', run: collectCpuCores },
  { name: 'guests', level: 'normal', storeKey: 'normal.guests', run: collectGuests },
  { name: 'storages', level: 'normal', storeKey: 'normal.storages', run: collectStorages },
  { name: 'servers', level: 'normal', storeKey: 'normal.servers', run: collectServers },
  { name: 'tasks', level: 'normal', storeKey: 'normal.tasks', run: collectTasks, intervalMs: UNHURRIED },
  { name: 'guest-rrd', level: 'slow', storeKey: 'slow.guestRrd', run: collectGuestRrd },
  { name: 'storage-layout', level: 'normal', storeKey: 'normal.storageLayout', run: collectStorageLayout, intervalMs: UNHURRIED },
  { name: 'pool-io', level: 'normal', storeKey: 'normal.poolIo', run: collectPoolIo },
  // the gateway whatever it runs: node_exporter basics + which proxy / protection / VPN tools are found
  { name: 'gateway-base', level: 'normal', storeKey: 'normal.gatewayBase', run: collectGatewayBase },
  { name: 'targets', level: 'normal', storeKey: 'normal.targets', run: collectTargets, intervalMs: UNHURRIED },
  { name: 'backups', level: 'normal', storeKey: 'normal.backups', run: collectBackups, intervalMs: UNHURRIED },
  // CMD's own backup plans and the list of every copy (lib/backupPlans.ts); says only when there is something new to fetch
  { name: 'backup-plans', level: 'normal', storeKey: 'normal.backupPlans', run: backupTick, intervalMs: UNHURRIED },
  { name: 'host-status', level: 'normal', storeKey: 'normal.hostStatus', run: collectHostStatus },
  { name: 'net-io', level: 'normal', storeKey: 'normal.netIo', run: collectNetIo },
  { name: 'custom-tiles', level: 'normal', storeKey: 'normal.customTiles', run: collectCustomTiles },
  { name: 'kpi', level: 'normal', storeKey: 'normal.kpi', run: collectKpi },
  { name: 'alerts-full', level: 'normal', storeKey: 'normal.alertsFull', run: collectAlertsFull, intervalMs: UNHURRIED, needs: alertmanagerConfigured },
  // CMD's own alert rules (Events → Alerts): PromQL against Prometheus, the state lives in process memory
  { name: 'cmd-alerts', level: 'normal', storeKey: 'normal.cmdAlerts', run: evaluateRules, intervalMs: UNHURRIED },
  // the addresses set on device pages, pinged from here (lib/pinger.ts)
  { name: 'pings', level: 'normal', storeKey: 'normal.pings', run: pingTick, intervalMs: UNHURRIED, needs: pingsItself },
  { name: 'snapshot-age', level: 'slow', storeKey: 'slow.snapshot', run: collectSnapshotAge },
  // Physical hardware for the diagram on /infrastructure (server, shelf, switch; checks the enclosure and switch modules itself)
  { name: 'hardware', level: 'normal', storeKey: 'normal.hardware', run: collectHardware, intervalMs: UNHURRIED },
  // the equipment registry: its site view (rack diagram, port labels) and discovery of disks and cables
  { name: 'registry', level: 'slow', storeKey: 'slow.registry', run: registryTick },
]

const collectors: Collector[] = [...CORE, ...MODULE_COLLECTORS]

const STARTED = '__cmd_collectors_started__'

// Run state of every collector — for /api/health and the logs.
export interface CollectorHealth {
  name: string
  intervalMs: number
  running: boolean
  failures: number        // failed runs in a row
  lastOkAt: number | null // ms epoch
  lastError: string | null
  disabled: boolean       // module off or no Prometheus — not polled on purpose
}
const HEALTH = '__cmd_collector_health__'
function health(): Map<string, CollectorHealth> {
  const g = globalThis as unknown as Record<string, Map<string, CollectorHealth> | undefined>
  return (g[HEALTH] ??= new Map())
}
export function collectorHealth(): CollectorHealth[] {
  return Array.from(health().values())
}

export function startCollectors(): void {
  const g = globalThis as unknown as Record<string, boolean>
  if (g[STARTED]) return
  g[STARTED] = true

  for (const c of collectors) {
    const intervalMs = c.intervalMs ?? INTERVALS[c.level]
    const h: CollectorHealth = { name: c.name, intervalMs, running: false, failures: 0, lastOkAt: null, lastError: null, disabled: false }
    health().set(c.name, h)
    // retries make sense only when there is time for them before the next run
    const retries = intervalMs >= 15_000 ? 2 : 0

    const tick = async () => {
      // the previous run is still waiting (hung source): do not pile runs up, their late answers would
      // overwrite newer data out of order
      if (h.running) { observeCollectorSkipped(c.name); return }
      h.running = true
      const t0 = process.hrtime.bigint()
      try {
        // the addresses this site reads from may have been changed in Settings since the last tick
        await refreshEndpoints()
        // module disabled in site.json — do not poll (checked on every tick: enabling it is picked up without a restart)
        if ((c.module && !moduleOn(c.module)) || (c.needs && !c.needs()) || ((c.needsPrometheus ?? !NO_PROMETHEUS.has(c.name)) && !prometheusConfigured())) {
          h.disabled = true
          put(c.storeKey, { disabled: true }, false)
          return
        }
        h.disabled = false
        const data = await withRetry(() => c.run(), { retries, timeoutMs: Math.min(10_000, intervalMs * 2) })
        put(c.storeKey, data, false)
        if (h.failures > 0) logger.info({ audit: 'collector', collector: c.name, failedRuns: h.failures }, 'collector recovered')
        h.failures = 0
        h.lastOkAt = Date.now()
        h.lastError = null
        observeCollector(c.name, 'ok', Number(process.hrtime.bigint() - t0) / 1e9, 0)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        h.failures++
        h.lastError = msg
        // the first failure and every 20th are warnings; the rest would flood the log every few seconds
        const log = h.failures === 1 || h.failures % 20 === 0 ? logger.warn.bind(logger) : logger.debug.bind(logger)
        log({ audit: 'collector', collector: c.name, err: msg, failures: h.failures }, 'collector failed, keeping last data as stale')
        putFailure(c.storeKey, msg)
        observeCollector(c.name, 'error', Number(process.hrtime.bigint() - t0) / 1e9, h.failures)
      } finally {
        h.running = false
      }
    }
    void tick()
    setInterval(tick, intervalMs).unref()
  }
  logger.info({ audit: 'collector', count: collectors.length, intervals: INTERVALS }, 'collectors started (in-process)')
}
