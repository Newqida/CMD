// Which metric names a server answers to.
//
// node_exporter and windows_exporter measure the same machine and agree on almost nothing: a Windows box
// has no load average, its disks come labelled `volume` rather than `mountpoint`, and even idle CPU has
// another name. Until now every query here was written for node_exporter, so a Windows server was
// inventoried in full and had no figures at all — the page simply showed dashes.
//
// So the queries live in one place, in two families, and the agent's own reported OS picks the family. A
// family nobody recognises gets the Linux one: that is what almost every server is, and a wrong guess costs
// an empty panel rather than a wrong number.

import { rate } from '@/lib/collect/rate'

/** What is scraping this server. */
export type MetricFamily = 'node' | 'windows'

/** The OS string an agent reports ("Windows Server 2019", "Debian GNU/Linux 13") decides. */
export function familyFor(os: string | null | undefined): MetricFamily {
  return /windows/i.test(os ?? '') ? 'windows' : 'node'
}

/** PromQL is built with the host in a label, so a quote in a hostname must not end the selector. */
export const safeHost = (hostname: string): string => hostname.replace(/["\\{}]/g, '')

export interface ServerQueries {
  /** busy CPU, per cent */
  cpuPct: string
  memUsed: string
  memTotal: string
  /** seconds since boot */
  uptime: string
  /** Linux only: Windows has no load average, and inventing one from CPU queue length would be a lie */
  load1: string | null
  /** how many logical processors the exporter reports */
  threads: string
  netIn: string
  netOut: string
  /** filesystems: size and free, by whatever the family calls a mount point */
  fsSize: string
  fsAvail: string
  /** the label that names a filesystem in this family */
  fsLabel: 'mountpoint' | 'volume'
}

/** Interfaces that are not real: the loopback, container plumbing on Linux, tunnels on Windows. */
const NODE_NICS = 'device!~"lo|veth.*|docker.*"'
const WINDOWS_NICS = 'nic!~"isatap.*|Teredo.*|Loopback.*"'
/** Filesystems that are not disks: temporary and read-only layers on Linux, reserved volumes on Windows. */
// MetricsQL reads a quoted string by Go's rules before the regexp ever sees it, and \. is not an escape
// there: written once it answers 400 "cannot parse string literal", and the whole block disappears from
// the page. Doubled, the string holds \. and the regexp gets its escaped dot.
// A ZFS snapshot is mounted under <dataset>/.zfs/snapshot/<name> and has fstype zfs like the dataset it
// belongs to, so only the path tells them apart. It is not storage of its own — node_exporter reports it
// with the numbers of the filesystem it was taken from — and a host with daily auto-snapshots has dozens
// of them, which would be the whole list.
const NODE_FS = String.raw`fstype!~"tmpfs|overlay|squashfs|ramfs",mountpoint!~".*/\\.zfs/snapshot/.*"`
const WINDOWS_FS = 'volume!~"HarddiskVolume.*"'

export function serverQueries(hostname: string, family: MetricFamily): ServerQueries {
  const host = safeHost(hostname)
  const sel = `{cmd_host="${host}"}`
  if (family === 'windows') {
    return {
      cpuPct: `100 - avg(${rate(`windows_cpu_time_total{cmd_host="${host}",mode="idle"}`, 'now')}) * 100`,
      // windows_exporter calls free memory "available"; total comes from the computer system collector
      memUsed: `windows_cs_physical_memory_bytes${sel} - windows_memory_available_bytes${sel}`,
      memTotal: `windows_cs_physical_memory_bytes${sel}`,
      // this one is the boot time as a unix timestamp, despite the name
      uptime: `time() - windows_system_system_up_time${sel}`,
      load1: null,
      threads: `count(windows_cpu_time_total{cmd_host="${host}",mode="idle"})`,
      netIn: `sum(${rate(`windows_net_bytes_received_total{cmd_host="${host}",${WINDOWS_NICS}}`, 'now')})`,
      netOut: `sum(${rate(`windows_net_bytes_sent_total{cmd_host="${host}",${WINDOWS_NICS}}`, 'now')})`,
      fsSize: `windows_logical_disk_size_bytes{cmd_host="${host}",${WINDOWS_FS}}`,
      fsAvail: `windows_logical_disk_free_bytes{cmd_host="${host}",${WINDOWS_FS}}`,
      fsLabel: 'volume',
    }
  }
  return {
    // cmd_node_*: a host the site's collector reads over its API gives ready figures, not counters (lib/sourceReadings.ts)
    cpuPct: `100 - avg(${rate(`node_cpu_seconds_total{cmd_host="${host}",mode="idle"}`, 'now')}) * 100 or cmd_node_cpu_percent${sel}`,
    memUsed: `node_memory_MemTotal_bytes${sel} - node_memory_MemAvailable_bytes${sel}`,
    memTotal: `node_memory_MemTotal_bytes${sel}`,
    uptime: `time() - node_boot_time_seconds${sel}`,
    load1: `node_load1${sel}`,
    threads: `count(node_cpu_seconds_total{cmd_host="${host}",mode="idle"})`,
    netIn: `sum(${rate(`node_network_receive_bytes_total{cmd_host="${host}",${NODE_NICS}}`, 'now')}) or cmd_node_network_receive_bytes_per_second${sel}`,
    netOut: `sum(${rate(`node_network_transmit_bytes_total{cmd_host="${host}",${NODE_NICS}}`, 'now')}) or cmd_node_network_transmit_bytes_per_second${sel}`,
    fsSize: `node_filesystem_size_bytes{cmd_host="${host}",${NODE_FS}}`,
    fsAvail: `node_filesystem_avail_bytes{cmd_host="${host}",${NODE_FS}}`,
    fsLabel: 'mountpoint',
  }
}

/**
 * The list of servers asks one question for all of them at once, so each figure is asked in both families
 * and the answers are merged. A host answers in one family only — whichever exporter is actually running on
 * it — so there is nothing to reconcile, and a mixed fleet stops being a reason for empty columns.
 */
export interface FleetQueries { cpuPct: string[]; memUsed: string[]; memTotal: string[]; uptime: string[] }

export const FLEET_QUERIES: FleetQueries = {
  cpuPct: [
    // first: a host that also gives counters is known by those, and a later answer replaces an earlier one
    'max by (cmd_host) (cmd_node_cpu_percent)',
    `100 - avg by (cmd_host) (${rate('node_cpu_seconds_total{mode="idle"}', 'now')}) * 100`,
    `100 - avg by (cmd_host) (${rate('windows_cpu_time_total{mode="idle"}', 'now')}) * 100`,
  ],
  memUsed: [
    'sum by (cmd_host) (node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes)',
    'sum by (cmd_host) (windows_cs_physical_memory_bytes - windows_memory_available_bytes)',
  ],
  memTotal: [
    'sum by (cmd_host) (node_memory_MemTotal_bytes)',
    'sum by (cmd_host) (windows_cs_physical_memory_bytes)',
  ],
  uptime: [
    'max by (cmd_host) (time() - node_boot_time_seconds)',
    'max by (cmd_host) (time() - windows_system_system_up_time)',
  ],
}
