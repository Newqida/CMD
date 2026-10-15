import axios from 'axios'
import { loadInventory, prometheusAuth } from './inventory'
import { observePrometheusQuery } from './metrics'

// Prometheus URL. Priority:
//   1. env PROMETHEUS_URL (for local dev/CI)
//   2. inventory.json prometheus.url (portable deploy)
//   3. default in inventory.ts
// The Prometheus port must be reachable from the CMD host.
//
// Resolved LAZILY: build time (next build) must not read inventory.json,
// otherwise any fs quirk in CI breaks the build. On the first real request to
// Prometheus loadInventory() reads the file (with a TTL cache), then the axios instance is reused.
let _promClient: ReturnType<typeof axios.create> | null = null
function getPromClient() {
  if (_promClient) return _promClient
  _promClient = axios.create({
    baseURL: process.env.PROMETHEUS_URL ?? loadInventory().prometheus.url,
    timeout: 10000,
    auth: prometheusAuth(),
  })
  return _promClient
}

export interface PromSample {
  ts: number    // unix seconds
  value: number
}

export interface PromSeries {
  labels: Record<string, string>
  samples: PromSample[]
}

export interface QueryRangeOptions {
  query: string
  start: number   // unix seconds
  end:   number   // unix seconds
  step:  number   // seconds between samples
}

export async function queryRange(opts: QueryRangeOptions): Promise<PromSeries[]> {
  const start = process.hrtime.bigint()
  let status = 500
  try {
    const res = await getPromClient().get('/api/v1/query_range', {
      params: {
        query: opts.query,
        start: opts.start,
        end:   opts.end,
        step:  opts.step,
      },
    })
    status = res.status
    if (res.data?.status !== 'success') return []
    return (res.data.data?.result ?? []).map((r: { metric: Record<string, string>; values: [number, string][] }) => ({
      labels: r.metric,
      samples: r.values.map(([ts, v]) => ({ ts, value: parseFloat(v) })),
    }))
  } catch {
    return []
  } finally {
    observePrometheusQuery('range', status, Number(process.hrtime.bigint() - start) / 1e9)
  }
}

export async function queryInstant(query: string): Promise<PromSeries[]> {
  const start = process.hrtime.bigint()
  let status = 500
  try {
    const res = await getPromClient().get('/api/v1/query', { params: { query } })
    status = res.status
    if (res.data?.status !== 'success') return []
    return (res.data.data?.result ?? []).map((r: { metric: Record<string, string>; value: [number, string] }) => ({
      labels: r.metric,
      samples: [{ ts: r.value[0], value: parseFloat(r.value[1]) }],
    }))
  } catch {
    return []
  } finally {
    observePrometheusQuery('instant', status, Number(process.hrtime.bigint() - start) / 1e9)
  }
}

// Prometheus label of the physical host — from inventory.json (host.prometheusInstance).
// The PromQL strings below use the placeholder ${HOST_LABEL}, substituted on
// the first access to PROM_QUERIES (lazy, so build time does not read the inventory).
let _hostLabel: string | null = null
function getHostLabel(): string {
  if (_hostLabel) return _hostLabel
  _hostLabel = loadInventory().host.prometheusInstance
  return _hostLabel
}

function getHostNic(): string {
  return loadInventory().rack.find((r) => r.metrics?.nics?.length)?.metrics?.nics?.[0] ?? 'eth0'
}

// Pre-defined queries — the single source of truth for PromQL, to avoid
// magic strings in the routes.
const RAW_QUERIES = {
  cpuUsagePercent: '100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)',
  memUsagePercent:
    '(1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100',
  // Per-instance used memory in bytes — needed for the stacked chart, to
  // stack the used memory of several hosts visually.
  memUsedBytes:
    'node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes',
  load1: 'node_load1',

  // Host temperature sensors from node_exporter (--collector.hwmon).
  // Filter: instance="${HOST_LABEL}" — the physical host only. LXC containers
  // see the same /dev/coretemp0 sensors through the kernel (not separate CPUs,
  // but a view of the same hardware), the filter removes the duplicates.
  //
  // The join with node_hwmon_sensor_label brings a human name ("Package id 0",
  // "Core 0"). The matching keys include instance — without it there is a many-to-many error
  // when the same (chip,sensor) exists on several instances.
  //
  // The fallback `or on(...) node_hwmon_temp_celsius{...}` returns sensors without
  // a label — they come back with an empty label (the UI shows the sensor name instead).
  //
  // Requires: apt install lm-sensors + sensors-detect on the Proxmox host, and
  // node_exporter with --collector.hwmon (enabled by default).
  hostTemps: 'node_hwmon_temp_celsius{instance="${HOST_LABEL}"} * on(chip,sensor,instance) group_left(label) node_hwmon_sensor_label or on(chip,sensor,instance) node_hwmon_temp_celsius{instance="${HOST_LABEL}"}',

  // Cluster-wide aggregates (for the KPI cards):
  // avg CPU% over all instances, scalar
  cpuAvgAll: 'avg(100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100))',
  // total used RAM in bytes over all instances
  memUsedBytesAll: 'sum(node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes)',
  // root fs usage (the Proxmox node only) — bytes
  rootfsUsedBytesProxmox: 'node_filesystem_size_bytes{mountpoint="/",instance="${HOST_LABEL}"} - node_filesystem_avail_bytes{mountpoint="/",instance="${HOST_LABEL}"}',

  // Disk I/O on the host — summed over all pool disks (sdb..sdj).
  // node_exporter --collector.diskstats. Filtered by the pool devices so
  // the system disk (sda behind the RAID controller) and loop devices are not mixed in.
  // regex: sd[b-j] covers the pool disks + slog/l2arc/special.
  storageReadBytesRate:  'sum(rate(node_disk_read_bytes_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',
  storageWriteBytesRate: 'sum(rate(node_disk_written_bytes_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',
  storageReadIOPS:       'sum(rate(node_disk_reads_completed_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',
  storageWriteIOPS:      'sum(rate(node_disk_writes_completed_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',

  // System disk (sda behind the RAID controller) — separate metrics for the root fs.
  systemReadBytesRate:   'rate(node_disk_read_bytes_total{instance="${HOST_LABEL}",device="sda"}[5m])',
  systemWriteBytesRate:  'rate(node_disk_written_bytes_total{instance="${HOST_LABEL}",device="sda"}[5m])',
  systemReadIOPS:        'rate(node_disk_reads_completed_total{instance="${HOST_LABEL}",device="sda"}[5m])',
  systemWriteIOPS:       'rate(node_disk_writes_completed_total{instance="${HOST_LABEL}",device="sda"}[5m])',

  // ZFS ARC (RAM cache). All bytes, cumulative counters except sizes.
  zfsArcSize:            'node_zfs_arc_size{instance="${HOST_LABEL}"}',
  zfsArcCMax:            'node_zfs_arc_c_max{instance="${HOST_LABEL}"}',
  zfsArcMetadataSize:    'node_zfs_arc_metadata_size{instance="${HOST_LABEL}"}',
  zfsArcDataSize:        'node_zfs_arc_data_size{instance="${HOST_LABEL}"}',
  // Hit rate over the last 5 minutes — the working metric, reflects the current workload.
  // Guard: if the denominator is 0 (no activity) — return 100 through an `or` clause,
  // so NaN is never shown.
  zfsArcHitRate5m:       '(rate(node_zfs_arc_hits{instance="${HOST_LABEL}"}[5m]) / (rate(node_zfs_arc_hits{instance="${HOST_LABEL}"}[5m]) + rate(node_zfs_arc_misses{instance="${HOST_LABEL}"}[5m])) * 100) or on() vector(100)',
  zfsArcHitRateLifetime: 'node_zfs_arc_hits / (node_zfs_arc_hits + node_zfs_arc_misses) * 100',

  // ZFS L2ARC (SSD cache — L2 layer).
  zfsL2Size:             'node_zfs_arc_l2_size{instance="${HOST_LABEL}"}',
  zfsL2Asize:            'node_zfs_arc_l2_asize{instance="${HOST_LABEL}"}',
  zfsL2HitRate5m:        '(rate(node_zfs_arc_l2_hits{instance="${HOST_LABEL}"}[5m]) / (rate(node_zfs_arc_l2_hits{instance="${HOST_LABEL}"}[5m]) + rate(node_zfs_arc_l2_misses{instance="${HOST_LABEL}"}[5m])) * 100) or on() vector(0)',
  zfsL2HitRateLifetime:  'node_zfs_arc_l2_hits / (node_zfs_arc_l2_hits + node_zfs_arc_l2_misses) * 100',
  zfsL2ReadBytesRate:    'rate(node_zfs_arc_l2_read_bytes{instance="${HOST_LABEL}"}[5m])',
  zfsL2WriteBytesRate:   'rate(node_zfs_arc_l2_write_bytes{instance="${HOST_LABEL}"}[5m])',

  // ZFS pool state + dataset I/O. state: 0=ONLINE, 1=DEGRADED, 2=FAULTED...
  // Dataset counters are aggregated with sum() over all datasets of the pool — node_exporter
  // reports them per dataset (dataset label), and we need a pool-level view.
  zfsPoolState:          'node_zfs_zpool_state{zpool!="rpool"}',
  zfsPoolReadBytesRate:  'sum(rate(node_zfs_zpool_dataset_nread{zpool!="rpool"}[5m]))',
  zfsPoolWriteBytesRate: 'sum(rate(node_zfs_zpool_dataset_nwritten{zpool!="rpool"}[5m]))',
  zfsPoolReadIOPS:       'sum(rate(node_zfs_zpool_dataset_reads{zpool!="rpool"}[5m]))',
  zfsPoolWriteIOPS:      'sum(rate(node_zfs_zpool_dataset_writes{zpool!="rpool"}[5m]))',

  // Host network I/O — only the server's physical uplink (the first of rack[].metrics.nics).
  // vmbr0/veth/tap/lo/docker/fw* are excluded — that is virtual traffic inside the host, not the uplink.
  hostNetRxBytesRate: 'sum(rate(node_network_receive_bytes_total{instance="${HOST_LABEL}",device="${HOST_NIC}"}[5m]))',
  hostNetTxBytesRate: 'sum(rate(node_network_transmit_bytes_total{instance="${HOST_LABEL}",device="${HOST_NIC}"}[5m]))',
} as const

// Lazy substitution through a Proxy: ${HOST_LABEL} is resolved only when a route
// actually reads PROM_QUERIES.X, not when the module is imported. So build time never
// touches inventory.json — important for CI where the fs may be in an unexpected
// state. Every substituted string is cached.
const _cache: Partial<Record<keyof typeof RAW_QUERIES, string>> = {}
export const PROM_QUERIES = new Proxy(RAW_QUERIES, {
  get(target, prop: string) {
    if (!(prop in target)) return undefined
    const k = prop as keyof typeof RAW_QUERIES
    if (_cache[k] !== undefined) return _cache[k]
    _cache[k] = target[k].replace(/\$\{HOST_LABEL\}/g, getHostLabel()).replace(/\$\{HOST_NIC\}/g, getHostNic())
    return _cache[k]
  },
}) as unknown as { [K in keyof typeof RAW_QUERIES]: string }

