import { describe, it, expect } from 'vitest'
import { createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync } from 'crypto'
import { sealForCollector, sealedFor, sourceKeyId, sourcePublicKey } from '@/lib/sourceSeal'
import { cleanAddress, validSource } from '@/lib/sources'
import { answerOf, mergeReadings, READING_LIFE_MS, storedTarget } from '@/lib/sourceStore'
import { guestMetrics, netRate, normalizeHostFigures, exposition, facePorts, normalizeSwitch, parseSmart, pveMetrics, pveNetCounters, pveSnapshot } from '@/lib/sourceReadings'
import { getGuestRrd, getNodeStatus, listGuests, listPhysicalDisks } from '@/lib/proxmox'
import { normalizeSnapshot } from '@/lib/registry/snapshot'

const collector = () => {
  const k = generateKeyPairSync('x25519')
  return { priv: k.privateKey, pub: k.publicKey.export({ format: 'jwk' }).x as string }
}

/** what agent/sources.go does with a sealed password */
function unseal(sealed: string, c: ReturnType<typeof collector>, binding: string): string {
  const [v, id, eph, iv, data] = sealed.split('.')
  const pub = Buffer.from(c.pub, 'base64url')
  expect([v, id]).toEqual(['x1', sourceKeyId(pub)])
  const e = Buffer.from(eph, 'base64url'), body = Buffer.from(data, 'base64url')
  const shared = diffieHellman({ privateKey: c.priv, publicKey: createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: eph }, format: 'jwk' }) })
  const d = createDecipheriv('aes-256-gcm', Buffer.from(hkdfSync('sha256', shared, Buffer.concat([e, pub]), 'cmd-source-v1', 32)), Buffer.from(iv, 'base64url'))
  d.setAAD(Buffer.from(binding)); d.setAuthTag(body.subarray(-16))
  return Buffer.concat([d.update(body.subarray(0, -16)), d.final()]).toString()
}

describe('sealing a password to a collector', () => {
  const to = { id: 's1', kind: 'proxmox', address: '10.0.0.10', username: 'root@pam' }
  it('opens with the key of that collector and for that address only', () => {
    const c = collector()
    const sealed = sealForCollector({ password: 'пароль ' }, c.pub, to)
    expect(sealed).not.toContain('пароль')
    expect(JSON.parse(unseal(sealed, c, 's1\nproxmox\n10.0.0.10\nroot@pam'))).toEqual({ password: 'пароль ' })
    expect(() => unseal(sealed, c, 's1\nproxmox\n10.0.0.66\nroot@pam')).toThrow()
  })
  it('knows whose it is', () => {
    const a = collector(), b = collector()
    const sealed = sealForCollector({ password: 'x' }, a.pub, to)
    expect(sealedFor(sealed, a.pub)).toBe(true)
    expect(sealedFor(sealed, b.pub)).toBe(false)
    expect(sealedFor(null, a.pub)).toBe(false)
    expect(sourcePublicKey('short')).toBeNull()
  })
})

describe('what a person may type', () => {
  it('takes an address the way the browser shows it', () => {
    expect(cleanAddress(' https://PVE.lan:8006/#v1 ')).toEqual({ address: 'pve.lan:8006' })
    expect(cleanAddress('10.0.0.2')).toEqual({ address: '10.0.0.2' })
  })
  it('refuses what is no address, and the collector itself', () => {
    for (const x of ['', '10.0.0', '10.0.0.300', 'a b', 'user@host', '10.0.0.2:99999']) expect(cleanAddress(x), x).toEqual({ problem: 'address' })
    for (const x of ['localhost', '127.0.0.1:8006', '169.254.169.254', '0.0.0.0', '224.0.0.1']) expect(cleanAddress(x), x).toEqual({ problem: 'address-local' })
  })
  it('knows how the users of Proxmox and SNMPv3 are written', () => {
    const pve = { kind: 'proxmox', address: '10.0.0.10', password: 'x' }
    for (const username of ['root', 'root@pam', 'cmd@pve!hub']) expect(validSource({ ...pve, username }), username).not.toHaveProperty('problem')
    for (const username of ['', 'a@b@c', 'root@pam!', 'x y@pam']) expect(validSource({ ...pve, username }), username).toEqual({ problem: 'username' })
    expect(validSource({ ...pve, username: 'root', password: '' })).toEqual({ problem: 'password' })
    expect(validSource({ kind: 'snmp', address: '10.0.0.2', password: 'ro' })).toMatchObject({ username: '', password: 'ro' })
    expect(validSource({ kind: 'snmp', address: '10.0.0.2', username: 'cmd', password: 'short' })).toEqual({ problem: 'password-short' })
    expect(validSource({ kind: 'ssh', address: '10.0.0.2', password: 'x' })).toEqual({ problem: 'kind' })
  })
})

const NOW = Date.UTC(2026, 0, 10)
const at = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, data]) => [k, { at: NOW, data }]))
const READ = at({
  '/nodes/pve1/status': { cpu: 0.125, uptime: 1000, memory: { total: 100, used: 40 }, loadavg: ['0.5', '0.4', '0.3'], rootfs: { total: 50, avail: 20, used: 30 }, cpuinfo: { model: 'Xeon', sockets: 2, cores: 6, cpus: 24, mhz: '2660' }, pveversion: 'pve-manager/9.1.1/abc' },
  '/nodes/pve1/lxc': [{ vmid: 101, name: 'web', status: 'running' }],
  '/nodes/pve1/qemu': [],
  '/nodes/pve1/network': [{ iface: 'eno2', type: 'eth', altnames: ['enp1s0f1', 'enx020000000022'] }, { iface: 'eno1', type: 'eth', active: 1, altnames: ['enx020000000020'] },
    { iface: 'enp5s0f1', type: 'eth' }, { iface: 'vmbr0', type: 'bridge', active: 1 }],
  '/nodes/pve1/lxc/101/rrddata?timeframe=day&cf=AVERAGE': [{ time: 1, cpu: 0.5 }],
  '/nodes/pve1/rrddata?timeframe=hour&cf=AVERAGE': [{ time: 1, netin: 10, netout: 5 }, { time: 2, netin: 20, netout: 7, cpu: 0.25 }, { time: 3 }],
  '/nodes/pve1/disks/list?skipsmart=1': [
    { devpath: '/dev/sda', model: 'WDC_WD5000', serial: 'WD-1', size: 500, wwn: '0x1', type: 'hdd' },
    { devpath: '/dev/sdb', model: 'SAS', serial: 'S-2', size: 300, wwn: 'unknown', type: 'hdd' },
    { devpath: '/dev/sdc', model: 'PERC_6_i', serial: '60026b', size: 900, type: 'unknown' },
  ],
  '/nodes/pve1/disks/smart?disk=%2Fdev%2Fsda': { health: 'PASSED', type: 'ata', attributes: [
    { id: '  9', name: 'Power_On_Hours', value: 60, raw: '29500' }, { id: '194', name: 'Temperature_Celsius', value: 110, raw: '33 (Min/Max 20/45)' }, { id: '197', name: 'Current_Pending_Sector', value: 100, raw: '0' }] },
  '/nodes/pve1/disks/smart?disk=%2Fdev%2Fsdb': { health: 'FAILED!', type: 'text', text: 'Current Drive Temperature:     41 C\nnumber of hours powered up = 51234.50\n' },
})

describe('a Proxmox somebody else read', () => {
  it('is read by the functions that read a live one', async () => {
    const t = storedTarget('pve1', { at: '', readings: READ })
    expect(await getNodeStatus(t)).toMatchObject({ pveVersion: '9.1.1', cpu: { threads: 24 }, uptime: 1000 })
    expect(await listGuests(t)).toMatchObject([{ vmid: 101, type: 'lxc' }])
    expect((await listPhysicalDisks(t)).map((d) => d.serial)).toEqual(['WD-1', 'S-2', '60026b'])
    expect(await getGuestRrd('lxc', 101, 'day', t)).toHaveLength(1)
    await expect(getGuestRrd('lxc', 101, 'hour', t)).rejects.toThrow('has not read')
    await expect(t.http.post('/nodes/pve1/lxc/101/status/stop')).rejects.toThrow('only read')
  })
  it('does not take the disk of one question for another', () => {
    expect(answerOf(READ, '/nodes/pve1/disks/smart', { disk: '/dev/sdb' })).toMatchObject({ health: 'FAILED!' })
    expect(answerOf(READ, '/nodes/pve1/disks/smart', { disk: '/dev/sdc' })).toBeUndefined()
  })
  it('forgets what nobody has repeated', () => {
    const kept = mergeReadings({ old: { at: NOW - READING_LIFE_MS - 1, data: 1 }, recent: { at: NOW - 1000, data: 2 } }, { fresh: 3 }, NOW)
    expect(Object.keys(kept).sort()).toEqual(['fresh', 'recent'])
  })
  it('counts the running guests, and says nothing of what Proxmox did not', () => {
    const m = guestMetrics(at({
      '/nodes/pve1/lxc': [{ vmid: 101, status: 'running', cpu: 0.5, netin: 7, netout: 0, diskread: 9 }, { vmid: 102, status: 'stopped', netin: 5 }],
      '/nodes/pve1/qemu': [{ vmid: '200', status: 'running', cpu: 0.1 }],
    }), 'pve1')
    expect(m.map((x) => `${x.labels.vmid} ${x.name} ${x.value}`)).toEqual([
      '101 cmd_guest_cpu_ratio 0.5', '101 cmd_guest_receive_bytes_total 7', '101 cmd_guest_transmit_bytes_total 0', '101 cmd_guest_disk_read_bytes_total 9',
      '200 cmd_guest_cpu_ratio 0.1',
    ])
  })
  it('gives the figures an exporter would have given', () => {
    const m = pveMetrics(READ, 'pve1', NOW)
    const v = (name: string, labels: Record<string, string> = {}) => m.find((x) => x.name === name && Object.entries(labels).every(([k, y]) => x.labels[k] === y))?.value
    expect(v('cmd_node_cpu_percent')).toBe(25)
    expect(pveMetrics(at({ '/nodes/pve1/status': { cpu: 0.125 } }), 'pve1', NOW).find((x) => x.name === 'cmd_node_cpu_percent')?.value).toBe(12.5)
    expect(v('node_memory_MemAvailable_bytes')).toBe(60)
    expect(v('node_boot_time_seconds')).toBe(NOW / 1000 - 1000)
    expect(v('cmd_node_network_receive_bytes_per_second')).toBe(20)
    expect(v('smartctl_device_temperature', { device: 'sda' })).toBe(33)
    expect(v('smartctl_device_temperature', { device: 'sdb' })).toBe(41)
    expect(v('smartctl_device_power_on_seconds', { device: 'sdb' })).toBe(51234 * 3600)
    expect(v('smartctl_device_smart_status', { device: 'sdb' })).toBe(0)
    expect(v('smartctl_device_attribute', { device: 'sda', attribute_name: 'Current_Pending_Sector', attribute_value_type: 'raw' })).toBe(0)
  })
  it('makes the snapshot the server would have sent', () => {
    const s = normalizeSnapshot(pveSnapshot(READ, 'pve1', NOW, { vendor: 'Dell Inc.', model: 'PowerEdge R610', serial: '' }))
    expect(s).toMatchObject({ host: { hostname: 'pve1', os: 'Proxmox VE 9.1.1' }, system: { model: 'PowerEdge R610' } })
    expect(s?.host.virt).toBeUndefined()
    expect(s?.interfaces).toEqual([{ name: 'eno1', mac: '02:00:00:00:00:20', state: 'up' }, { name: 'eno2', mac: '02:00:00:00:00:22', state: 'down' }])
    expect(s?.disks).toMatchObject([{ name: 'sda', serial: 'WD-1', health: 'ok' }, { name: 'sdb', health: 'fail', wwn: '' }])
    expect(s?.disks).toHaveLength(2)
  })

  it('keeps the expansion slots a collector on the host itself reads from its firmware', () => {
    const slots = [{ number: 1, name: 'PCIe Slot 1', inUse: true, card: { name: 'SAS2308', class: 'sas' } }, { number: 2, name: 'PCIe Slot 2', inUse: false }]
    const s = normalizeSnapshot(pveSnapshot(READ, 'pve1', NOW, { vendor: 'Dell Inc.', model: 'PowerEdge R610' }, undefined, slots))
    expect(s?.slots).toMatchObject([{ number: 1, card: { name: 'SAS2308', class: 'sas' } }, { number: 2, inUse: false }])
  })
})

describe('a host whose collector runs in a container of it', () => {
  const host = normalizeHostFigures({
    cpus: [{ cpu: 0, idleUs: 5e6 }, { cpu: 1.5, idleUs: 1 }, 'x'],
    temps: [{ chip: 'platform_coretemp_1', name: 'coretemp', sensor: 'temp2', label: 'Core 0', celsius: 41 }, { chip: 'x', sensor: 'temp1', celsius: -128 }],
    disks: [{ name: 'sda', reads: 1, readBytes: 512, writes: 2, writeBytes: 1024, sata: 'SATA 3.1', rpm: 5400, form: '2.5 inches' }, { name: '../x', reads: 1 }],
    datasets: [{ pool: 'tank', dataset: 'tank/data', reads: 1, readBytes: 2, writes: 3, writeBytes: 4 }],
  })
  it('gives the load of every thread, the cores, the disks and the pools', () => {
    const m = pveMetrics(READ, 'pve1', NOW, host, { in: 7, out: 8 })
    const all = (name: string) => m.filter((x) => x.name === name).map((x) => [x.labels, x.value])
    expect(all('node_cpu_seconds_total')).toEqual([[{ cpu: '0', mode: 'idle' }, 5]])
    expect(all('node_hwmon_temp_celsius')).toEqual([[{ chip: 'platform_coretemp_1', sensor: 'temp2' }, 41]])
    expect(all('node_hwmon_chip_names')).toEqual([[{ chip: 'platform_coretemp_1', chip_name: 'coretemp' }, 1]])
    expect(all('node_disk_written_bytes_total')).toEqual([[{ device: 'sda' }, 1024]])
    expect(all('node_zfs_zpool_dataset_nread')).toEqual([[{ zpool: 'tank', dataset: 'tank/data' }, 2]])
    expect(all('cmd_node_network_receive_bytes_per_second')).toEqual([[{}, 7]])
    expect(all('smartctl_device_rotation_rate')).toEqual([[{ device: 'sda' }, 5400]])
    expect(m.filter((x) => x.name === 'smartctl_device').map((x) => [x.labels.protocol, x.labels.sata_version, x.labels.form_factor])).toEqual([['ATA', 'SATA 3.1', '2.5 inches'], ['SCSI', undefined, undefined]])
    expect(normalizeHostFigures(undefined)).toBeNull()
  })
  it('takes the network from two counts of Proxmox', () => {
    const answer = (timestamp: number, a: number, b: number) => ({ data: [{ id: 'node/pve1', metric: 'net_in', timestamp, value: a }, { id: 'node/pve1', metric: 'net_out', timestamp, value: b }, { id: 'node/other', metric: 'net_in', timestamp, value: 1 }] })
    const one = pveNetCounters(answer(100, 1000, 500), 'pve1')!, two = pveNetCounters(answer(110, 3000, 600), 'pve1')!
    expect(netRate(one, two)).toEqual({ in: 200, out: 10 })
    expect(netRate(two, one)).toBeNull()                          // the host was restarted
    expect(netRate(undefined, one)).toBeNull()
    expect(pveNetCounters({}, 'pve1')).toBeNull()
  })
})

it('SMART of an NVMe says what is left, not what is used', () => {
  const s = parseSmart({ health: 'PASSED', type: 'text', text: 'Temperature:                        36 Celsius\nPercentage Used:                    7%\nPower On Hours:                     1,234\n' })
  expect(s).toMatchObject({ ok: true, tempC: 36, hours: 1234, attributes: [{ name: 'SSD_Life_Left', value: 93 }] })
  expect(parseSmart(null)).toBeNull()
})

it('figures are written so that a name cannot break out of its label', () => {
  expect(exposition([{ name: 'm', labels: { port: 'a"b\n\\' }, value: 1 }, { name: 'n', labels: {}, value: NaN }], { cmd_source: 's' }, 5))
    .toBe('m{port="a\\"b \\\\",cmd_source="s"} 1 5')
})

it('a switch shows its sockets, not its VLANs', () => {
  const sw = normalizeSwitch({ uptime: 5, ports: [
    { index: 2, name: '2', type: 6, up: true, admin: true, mbps: 1000, in: 1, out: 2, mac: 'zz' }, { index: 1, name: '1', type: 117, up: false },
    { index: 60, name: 'DEFAULT_VLAN', type: 53, up: true }, { index: 61, name: 'Trk1', type: 6 }, { index: 0, name: 'x', type: 6 }],
  learned: { 2: ['aa:bb:cc:dd:ee:ff', 'nonsense'], bad: ['aa:bb:cc:dd:ee:ff'] } })
  expect(facePorts(sw!.ports).map((p) => p.name)).toEqual(['1', '2'])
  expect(sw!.learned).toEqual({ 2: ['aa:bb:cc:dd:ee:ff'] })
  expect(normalizeSwitch({})).toBeNull()
})
