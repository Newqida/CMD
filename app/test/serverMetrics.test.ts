import { describe, test, expect } from 'vitest'
import { familyFor, safeHost, serverQueries, FLEET_QUERIES } from '../src/lib/serverMetrics'

// A Windows server was inventoried in full and had no figures at all, because every query was written for
// node_exporter. These cover the part that decides which names to ask for.

describe('which exporter a server answers to', () => {
  test('what Windows calls itself, in the spellings agents actually report', () => {
    for (const os of ['Windows Server 2019', 'Microsoft Windows Server 2012 R2', 'windows', 'Windows 11 Pro']) {
      expect(familyFor(os)).toBe('windows')
    }
  })

  test('everything else is read as Linux, including nothing at all', () => {
    for (const os of ['Debian GNU/Linux 13', 'Ubuntu 24.04', 'AlmaLinux 9', '', null, undefined]) {
      expect(familyFor(os)).toBe('node')
    }
  })
})

describe('the queries of one server', () => {
  const linux = serverQueries('srv-01', 'node')
  const win = serverQueries('srv-01', 'windows')

  test('a Linux server is asked in node_exporter names', () => {
    expect(linux.cpuPct).toContain('node_cpu_seconds_total')
    expect(linux.memTotal).toContain('node_memory_MemTotal_bytes')
    expect(linux.fsLabel).toBe('mountpoint')
    expect(linux.load1).toContain('node_load1')
  })

  test('a Windows server is asked in windows_exporter names', () => {
    expect(win.cpuPct).toContain('windows_cpu_time_total')
    expect(win.memTotal).toContain('windows_cs_physical_memory_bytes')
    expect(win.uptime).toContain('windows_system_system_up_time')
    expect(win.fsSize).toContain('windows_logical_disk_size_bytes')
    expect(win.fsLabel).toBe('volume')
  })

  test('no node_exporter name leaks into the Windows family, or the panel would read as empty', () => {
    for (const q of Object.values(win)) {
      if (typeof q === 'string') expect(q).not.toContain('node_')
    }
  })

  test('Windows has no load average, and none is invented', () => {
    expect(win.load1).toBeNull()
  })

  test('every query names the host it is about', () => {
    for (const q of [...Object.values(linux), ...Object.values(win)]) {
      if (typeof q === 'string' && q.includes('{')) expect(q).toContain('cmd_host="srv-01"')
    }
  })
})

describe('a hostname cannot break out of its selector', () => {
  test('quotes and braces are dropped', () => {
    expect(safeHost('srv"-01')).toBe('srv-01')
    expect(safeHost('srv-01"} or up{')).toBe('srv-01 or up')
  })

  test('so the built query still has exactly one selector', () => {
    const q = serverQueries('evil"}+up{', 'windows')
    expect(q.memTotal).toBe('windows_cs_physical_memory_bytes{cmd_host="evil+up"}')
  })
})

describe('the list of servers', () => {
  test('asks each figure in both families, so a mixed fleet has no empty columns', () => {
    const entries = Object.entries(FLEET_QUERIES) as [string, string[]][]
    for (const [name, queries] of entries) {
      // a host read by a collector may add a third way of putting it (cmd_node_*)
      expect(queries.length, name).toBeGreaterThanOrEqual(2)
      expect(queries.some((q) => q.includes('node_')), name).toBe(true)
      expect(queries.some((q) => q.includes('windows_')), name).toBe(true)
      // aggregated by host, or the merge would have nothing to key on
      for (const q of queries) expect(q, name).toContain('by (cmd_host)')
    }
  })
})
