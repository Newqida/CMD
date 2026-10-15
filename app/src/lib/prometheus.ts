import axios from 'axios'
import { loadInventory, prometheusAuth } from './inventory'
import { observePrometheusQuery } from './metrics'

// Prometheus URL. Приоритет:
//   1. env PROMETHEUS_URL (для локальной dev/CI)
//   2. inventory.json prometheus.url (portable deploy)
//   3. default в inventory.ts (Prometheus текущей pve-инфры)
// VLAN 40 → :9090 открыт в rc.vlan40 на gateway.
//
// Резолвим ЛЕНИВО: build-time (next build) не должен читать inventory.json,
// иначе любые fs-квирки в CI ломают билд. При первом реальном запросе к
// Prometheus loadInventory() читает файл (с TTL cache), дальше — из axios instance.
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

// Prometheus label для физического хоста — из inventory.json (host.prometheusInstance).
// В PromQL строках ниже пишем плейсхолдер ${HOST_LABEL}, он подставляется при
// первом обращении к PROM_QUERIES (lazy, чтобы build-time не читал inventory).
let _hostLabel: string | null = null
function getHostLabel(): string {
  if (_hostLabel) return _hostLabel
  _hostLabel = loadInventory().host.prometheusInstance
  return _hostLabel
}

function getHostNic(): string {
  return loadInventory().rack.find((r) => r.metrics?.nics?.length)?.metrics?.nics?.[0] ?? 'eth0'
}

// Pre-defined queries — single source of truth для PromQL, чтобы не плодить
// magic strings в роутах.
const RAW_QUERIES = {
  cpuUsagePercent: '100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)',
  memUsagePercent:
    '(1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100',
  // Per-instance memory used в bytes — нужен для stacked chart, чтобы
  // визуально складывать используемую память нескольких хостов.
  memUsedBytes:
    'node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes',
  load1: 'node_load1',

  // Host temperature sensors от node_exporter (--collector.hwmon).
  // Filter: instance="${HOST_LABEL}" — только физический хост. LXC-контейнеры
  // видят те же самые /dev/coretemp0 sensors через ядро (это не отдельные CPU,
  // а вью одного и того же железа), фильтр убирает дубликаты.
  //
  // Джойн с node_hwmon_sensor_label подтягивает человеческое имя ("Package id 0",
  // "Core 0"). Matching keys включают instance — без этого many-to-many error
  // если один и тот же (chip,sensor) есть на разных instance.
  //
  // Fallback `or on(...) node_hwmon_temp_celsius{...}` возвращает датчики без
  // label — попадут в результат с пустым label (UI покажет sensor как fallback).
  //
  // Требует: apt install lm-sensors + sensors-detect на proxmox-host, и
  // node_exporter с --collector.hwmon (по умолчанию включён).
  hostTemps: 'node_hwmon_temp_celsius{instance="${HOST_LABEL}"} * on(chip,sensor,instance) group_left(label) node_hwmon_sensor_label or on(chip,sensor,instance) node_hwmon_temp_celsius{instance="${HOST_LABEL}"}',

  // Агрегаты по всему кластеру (для KPI карточек):
  // avg CPU% по всем instance, scalar
  cpuAvgAll: 'avg(100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100))',
  // total used RAM в bytes по всем instance
  memUsedBytesAll: 'sum(node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes)',
  // загрузка root fs (узел Proxmox только) — bytes
  rootfsUsedBytesProxmox: 'node_filesystem_size_bytes{mountpoint="/",instance="${HOST_LABEL}"} - node_filesystem_avail_bytes{mountpoint="/",instance="${HOST_LABEL}"}',

  // Disk I/O на хосте — суммарно по всем дискам pool (sdb..sdj).
  // node_exporter --collector.diskstats. Filter по устройствам pool чтобы
  // не примешивать sda (system disk на PERC 6/i) и loop-девайсы.
  // regex: sd[b-j] покрывает 8 дисков + slog/l2arc/special.
  storageReadBytesRate:  'sum(rate(node_disk_read_bytes_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',
  storageWriteBytesRate: 'sum(rate(node_disk_written_bytes_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',
  storageReadIOPS:       'sum(rate(node_disk_reads_completed_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',
  storageWriteIOPS:      'sum(rate(node_disk_writes_completed_total{instance="${HOST_LABEL}",device=~"sd[b-j]"}[5m]))',

  // System disk (PERC 6/i sda) — отдельные метрики для root fs.
  systemReadBytesRate:   'rate(node_disk_read_bytes_total{instance="${HOST_LABEL}",device="sda"}[5m])',
  systemWriteBytesRate:  'rate(node_disk_written_bytes_total{instance="${HOST_LABEL}",device="sda"}[5m])',
  systemReadIOPS:        'rate(node_disk_reads_completed_total{instance="${HOST_LABEL}",device="sda"}[5m])',
  systemWriteIOPS:       'rate(node_disk_writes_completed_total{instance="${HOST_LABEL}",device="sda"}[5m])',

  // ZFS ARC (RAM cache). Все bytes, cumulative counters где не size.
  zfsArcSize:            'node_zfs_arc_size{instance="${HOST_LABEL}"}',
  zfsArcCMax:            'node_zfs_arc_c_max{instance="${HOST_LABEL}"}',
  zfsArcMetadataSize:    'node_zfs_arc_metadata_size{instance="${HOST_LABEL}"}',
  zfsArcDataSize:        'node_zfs_arc_data_size{instance="${HOST_LABEL}"}',
  // Hit rate за последние 5 минут — рабочая метрика, отражает текущий workload.
  // Guard: если знаменатель 0 (нет активности) — возвращаем 100 через `or` clause,
  // чтоб не показывать NaN.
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
  // Dataset counters агрегируем sum() по всем datasets пула — node_exporter
  // отдаёт их per-dataset (dataset label), а нам нужен pool-level view.
  zfsPoolState:          'node_zfs_zpool_state{zpool!="rpool"}',
  zfsPoolReadBytesRate:  'sum(rate(node_zfs_zpool_dataset_nread{zpool!="rpool"}[5m]))',
  zfsPoolWriteBytesRate: 'sum(rate(node_zfs_zpool_dataset_nwritten{zpool!="rpool"}[5m]))',
  zfsPoolReadIOPS:       'sum(rate(node_zfs_zpool_dataset_reads{zpool!="rpool"}[5m]))',
  zfsPoolWriteIOPS:      'sum(rate(node_zfs_zpool_dataset_writes{zpool!="rpool"}[5m]))',

  // Host network I/O — только физический аплинк сервера (первый из rack[].metrics.nics).
  // vmbr0/veth/tap/lo/docker/fw* исключаем — это виртуалка внутри хоста, а не WAN.
  hostNetRxBytesRate: 'sum(rate(node_network_receive_bytes_total{instance="${HOST_LABEL}",device="${HOST_NIC}"}[5m]))',
  hostNetTxBytesRate: 'sum(rate(node_network_transmit_bytes_total{instance="${HOST_LABEL}",device="${HOST_NIC}"}[5m]))',
} as const

// Lazy substitution через Proxy: ${HOST_LABEL} резолвится только когда роут
// реально читает PROM_QUERIES.X, а не при импорте модуля. Так build-time не
// касается inventory.json — важно для CI где fs может быть в неожиданном
// состоянии. Кэшируем каждую подставленную строку.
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

