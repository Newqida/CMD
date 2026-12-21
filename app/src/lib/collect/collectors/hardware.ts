// normal.hardware — physical hardware for the diagram on /infrastructure: server, SAS HBA, disk shelf, switch,
// network devices (ping). Which devices exist and where their metrics come from — site.json → rack[].metrics and modules;
// a disabled module (ipmi / enclosure / switch / probes / smart) is not polled and its part of the snapshot is empty.
//
// Sources (all Prometheus):
//   cmd_hw_enclosure_* / cmd_hw_sas_*  — hw-textfile.py on the host (shelf SES + sysfs enclosure/sas_phy)   [enclosure]
//   smartctl_*                           — through normal.smart, joined by smart_device                      [smart]
//   node_disk_* / node_network_*         — the server's node_exporter (disk I/O, rear panel ports)
//   ipmi_*                               — fans, PSUs, inlet temperature, power                               [ipmi]
//   probe_success{job="blackbox-icmp"}   — router / access point / switch                                    [probes]
//   cmd_switch_*                     — sw-textfile.py (SNMP): ports, traffic, FDB                        [switch]
// No human-readable strings here — only ids; translation happens in the UI (infrastructure.hw.*).
// There may be several devices of each kind: one element of servers[] / shelves[] / switches[] per rack entry.

import { openLinkMemory } from '../linkMemory'
import { loadInventory, moduleOn } from '@/lib/inventory'
import { TEMPLATES, type RackEntry } from '@/lib/devices'
import { query, soleNodeInstance, type PromInstantResult } from '../prom'
import { get } from '../store'
import { metrics } from '@/lib/metrics'
import { collectSmart, hostOf, type SmartDisk, type SmartSnapshot } from './monitoring'

export interface HwDisk extends SmartDisk {
  bay: number
  blockDevice: string        // sdb…; for server bays — sda (the RAID virtual disk, I/O shared by its disks)
  sesOk: boolean
  /** disk state on the RAID controller (online / rebuild / failed / …); null — not behind a controller or no data */
  raidState: string | null
  rebuildPct: number | null
  readBps: number
  writeBps: number
  iops: number
}

export interface HwBay { bay: number; disk: HwDisk | null }

// network devices — from site.json (devices of kind router/ap/switch); the UI takes the role caption from the dictionary by kind
export interface HwNetDevice { id: string; kind: 'router' | 'ap' | 'switch'; name: string; ip: string; ok: boolean | null; rttMs: number | null }

export interface HwSwitchPort {
  port: number
  up: boolean
  speedMbps: number
  rxBps: number            // into the port (from the attached device)
  txBps: number            // out of the port
  errors: number           // errors in the last hour (in + out)
  macs: number             // number of learned MACs
  peers: string[]          // known devices (id from site.json → devices) or MAC addresses
  /** every device behind the port: name (site.json / Proxmox CT/VM / DNS), address from the host ARP table, vendor by MAC */
  devices: { mac: string; known: string | null; name: string; ip: string; vendor: string }[]
  lostSince: number | null // the link existed and was lost
}

// lostSince — the link existed and was lost (see linkMemory.ts); null — the link is up or has been gone for a long time
export interface HwNic { dev: string; label: string; up: boolean; speedMbps: number | null; rxBps: number; txBps: number; mac: string | null; lostSince: number | null }

// lostSince — when the link was lost (ms); null — the link is up or has not existed for a long time / ever (see linkMemory.ts)
export interface HwSas { hba: string; ports: { port: string; lanes: number; lanesUp: number; gbit: number; lostSince: number | null }[]; expanders: number }

export interface HwServer {
  key: string                     // rack[].device
  bays: HwBay[]
  fans: { name: string; rpm: number; ok: boolean }[]
  psus: { n: number; amps: number; volts: number; watts: number }[]
  ambientC: number | null
  watts: number | null
  powerOn: boolean | null
  cpuPct: number | null
  memPct: number | null
  sda: { readBps: number; writeBps: number; iops: number }
  nics: HwNic[]                   // interfaces in rear-panel port order
  bmc: { ip: string; reachable: boolean; nicMode: string } | null
  sas: HwSas
  /** RAID controller volumes: level and state (optimal / degraded / offline) */
  raid: { vd: string; level: string; state: string }[]
}

export interface HwShelf {
  key: string
  attachedTo: string | null       // key of the server whose HBA the shelf is attached to
  bays: HwBay[]
  psus: { psu: number; ok: boolean }[]
  fans: { fan: number; rpm: number | null; ok: boolean }[]
  temps: { sensor: string; celsius: number }[]
  maxTempC: number | null
  /** present=false — the module does not answer; hbaPort — which HBA port it is seen through (null — unknown) */
  ioModules: { module: string; ok: boolean; present: boolean; lostSince: number | null; hbaPort: string | null }[]
  pool: { name: string; state: string | null }
}

export interface HwSwitch { key: string; name: string; up: boolean | null; uptimeSec: number | null; ports: HwSwitchPort[] }

export interface HardwareSnapshot {
  servers: HwServer[]
  shelves: HwShelf[]
  switches: HwSwitch[]
  net: HwNetDevice[]
  /** device id → name (for switch port captions) */
  peerNames: Record<string, string>
  /** default server device id (when a rack entry has no device of its own in devices) */
  hostPeer: string | null
}

const n = (r: PromInstantResult | undefined): number | null => {
  const v = Number(r?.value[1])
  return Number.isFinite(v) ? v : null
}
// a pattern inside a PromQL string: escaped for the pattern, and that backslash once more for the string — an address
// such as 10.0.0.1:9100 with one backslash is refused by the store together with the whole question
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&')

// network ports change more often than SAS cables (a laptop left, a PC was switched off) — a loss is shown for a day
const LINK_TTL_MS = 86_400_000

export async function collectHardware(): Promise<HardwareSnapshot> {
  const site = loadInventory()
  const NET = site.devices.filter((d) => (d.kind === 'router' || d.kind === 'ap' || d.kind === 'switch') && d.ip)
    .map((d) => ({ id: d.id, kind: d.kind as HwNetDevice['kind'], name: d.name, ip: d.ip as string }))
  const KNOWN_MAC: Record<string, string> = {}
  for (const d of site.devices) for (const mac of d.macs ?? []) KNOWN_MAC[mac.toLowerCase()] = d.id

  // site devices: rack (site.json) + template
  const rack = (site.rack ?? []).map((entry) => ({ entry, tpl: TEMPLATES[entry.template] })).filter((x) => x.tpl)
  const srvE = rack.filter((x) => x.tpl.kind === 'server')
  const links = await openLinkMemory()
  // first run: fill the memory from a week of Prometheus history so things already unplugged do not look like "never existed"
  const seedRows = links.needsSeed && moduleOn('enclosure', site) ? await Promise.all([
    query('max_over_time((timestamp(cmd_hw_sas_host_phy_gbit) and cmd_hw_sas_host_phy_gbit > 0)[7d:5m])').catch(() => []),
    query('max_over_time(timestamp(cmd_hw_enclosure_iomodule_ok)[7d:5m])').catch(() => []),
  ]) : null
  const shelfE = rack.filter((x) => x.tpl.kind === 'shelf')
  const swE = rack.filter((x) => x.tpl.kind === 'switch')
  // an empty field means "find it": the host's own instance, else the one server the store has
  const fallbackInst = site.host.prometheusInstance || (srvE.some((x) => !x.entry.metrics?.instance) ? await soleNodeInstance() : '')
  const instOf = (e: RackEntry) => e.metrics?.instance || fallbackInst
  const jobOf = (e: RackEntry) => e.metrics?.ipmiJob || 'ipmi'
  const instRe = Array.from(new Set(srvE.map((x) => esc(instOf(x.entry))))).join('|') || 'none'
  const jobRe = Array.from(new Set(srvE.map((x) => esc(jobOf(x.entry))))).join('|') || 'none'
  const nicRe = Array.from(new Set(srvE.flatMap((x) => x.entry.metrics?.nics ?? []).map(esc))).join('|') || 'none'
  const HOST = `instance=~"${instRe}"`
  const IPMI = `job=~"${jobRe}"`

  const on = { enc: moduleOn('enclosure', site), sw: moduleOn('switch', site), ipmi: moduleOn('ipmi', site), probes: moduleOn('probes', site), smart: moduleOn('smart', site) }
  const none = Promise.resolve([] as PromInstantResult[])
  const q = (enabled: boolean, expr: string) => (enabled ? query(expr) : none)

  const smartEntry = get<SmartSnapshot>('normal.smart')
  const smart: SmartSnapshot = smartEntry && !smartEntry.stale && 'disks' in smartEntry.data
    ? smartEntry.data
    : on.smart ? await collectSmart() : { disks: [], summary: { total: 0, failed: 0, minWearLeftPct: null, uncorrectable: 0, reallocated: 0, crc: 0 } }
  const smartBy = new Map(smart.disks.map((d) => [d.device, d]))

  const [bays, bayOk, psuOk, fanOk, fanRpm, temps, iom, phys, raidPd, raidRb, raidVd, exps,
    rd, wr, rio, wio, ipmiFan, ipmiFanSt, ipmiA, ipmiV, ipmiT, ipmiW, chassis, cpu, mem, pool, probes, rtt,
    nicUp, nicSpeed, nicRx, nicTx, nicInfo, bmcLan, swUp, swUptime, swPortUp, swSpeed, swBytes, swErr, swMacs, swFdb] = await Promise.all([
    q(on.enc, 'cmd_hw_enclosure_bay'),
    q(on.enc, 'cmd_hw_enclosure_bay_ok'),
    q(on.enc, 'cmd_hw_enclosure_psu_ok'),
    q(on.enc, 'cmd_hw_enclosure_fan_ok'),
    q(on.enc, 'cmd_hw_enclosure_fan_rpm'),
    q(on.enc, 'cmd_hw_enclosure_temp_celsius'),
    q(on.enc, 'cmd_hw_enclosure_iomodule_ok'),
    q(on.enc, 'cmd_hw_sas_host_phy_gbit'),
    q(on.enc, 'cmd_hw_raid_pd_state'),
    q(on.enc, 'cmd_hw_raid_rebuild_percent'),
    q(on.enc, 'cmd_hw_raid_vd_state'),
    q(on.enc, 'count by (instance) (cmd_hw_sas_expander_info)'),
    query(`rate(node_disk_read_bytes_total{${HOST},device=~"sd[a-z]+"}[1m])`),
    query(`rate(node_disk_written_bytes_total{${HOST},device=~"sd[a-z]+"}[1m])`),
    query(`rate(node_disk_reads_completed_total{${HOST},device=~"sd[a-z]+"}[1m])`),
    query(`rate(node_disk_writes_completed_total{${HOST},device=~"sd[a-z]+"}[1m])`),
    q(on.ipmi, `ipmi_fan_speed_rpm{${IPMI}}`),
    q(on.ipmi, `ipmi_fan_speed_state{${IPMI}}`),
    q(on.ipmi, `ipmi_current_amperes{${IPMI}}`),
    q(on.ipmi, `ipmi_voltage_volts{${IPMI}}`),
    q(on.ipmi, `ipmi_temperature_celsius{${IPMI},name=~"Ambient Temp|Inlet Temp|Ambient"}`),
    q(on.ipmi, `ipmi_power_watts{${IPMI}}`),
    q(on.ipmi, `ipmi_chassis_power_state{${IPMI}}`),
    query(`1 - avg by (instance) (rate(node_cpu_seconds_total{${HOST},mode="idle"}[1m]))`),
    query(`1 - node_memory_MemAvailable_bytes{${HOST}} / node_memory_MemTotal_bytes{${HOST}}`),
    query(`node_zfs_zpool_state{${HOST}} == 1`),
    q(on.probes, 'probe_success{job="blackbox-icmp"}'),
    q(on.probes, 'probe_icmp_duration_seconds{job="blackbox-icmp",phase="rtt"}'),
    query(`node_network_up{${HOST},device=~"${nicRe}"}`),
    query(`node_network_speed_bytes{${HOST},device=~"${nicRe}"}`),
    query(`rate(node_network_receive_bytes_total{${HOST},device=~"${nicRe}"}[1m])`),
    query(`rate(node_network_transmit_bytes_total{${HOST},device=~"${nicRe}"}[1m])`),
    query(`node_network_info{${HOST},device=~"${nicRe}"}`),
    q(on.ipmi, 'cmd_hw_bmc_lan_reachable'),
    q(on.sw, 'cmd_switch_up'),
    q(on.sw, 'cmd_switch_uptime_seconds'),
    q(on.sw, 'cmd_switch_port_up'),
    q(on.sw, 'cmd_switch_port_speed_mbps'),
    q(on.sw, 'rate(cmd_switch_port_bytes_total[3m])'),
    q(on.sw, 'sum by (switch, port) (increase(cmd_switch_port_errors_total[1h]))'),
    q(on.sw, 'cmd_switch_port_macs'),
    q(on.sw, 'cmd_switch_fdb'),
  ])
  const wantsEnc = srvE.some((x) => x.entry.metrics?.enclosure) || shelfE.some((x) => x.entry.metrics?.enclosure)
  if (on.enc && wantsEnc && bays.length === 0) throw new Error('cmd_hw_enclosure_bay: no data (is hw-textfile.timer running on the host?)')

  // row selection: by instance (if the row has that label) and by an arbitrary label
  const ofInst = (rows: PromInstantResult[], inst: string | undefined) => rows.filter((r) => !inst || !r.metric.instance || r.metric.instance === inst)
  const firstOf = (rows: PromInstantResult[], inst: string, pred: (r: PromInstantResult) => boolean = () => true) => ofInst(rows, inst).find(pred)
  const ioOf = (inst: string, dev: string) => {
    const v = (rows: PromInstantResult[]) => n(firstOf(rows, inst, (r) => r.metric.device === dev)) ?? 0
    return { readBps: v(rd), writeBps: v(wr), iops: v(rio) + v(wio) }
  }

  const buildBays = (enclosure: string, inst: string): HwBay[] =>
    ofInst(bays, inst)
      .filter((r) => r.metric.enclosure === enclosure)
      .map((r) => {
        const bay = Number(r.metric.bay)
        if (r.value[1] !== '1') return { bay, disk: null }
        const s = smartBy.get(r.metric.smart_device)
        const dev = r.metric.device
        const base: SmartDisk = s ?? {
          device: r.metric.smart_device, host: hostOf(r.metric), role: '', model: '?', serial: '', smartOk: true, tempC: null, powerOnHours: null,
          wearLeftPct: null, loadCycles: null, loadCyclesRated: null, hddLifePct: null, reallocated: null, pending: null, uncorrectable: null, crc: null, capacityBytes: null, exitStatus: null, protocol: '',
        }
        const okRow = ofInst(bayOk, inst).find((x) => x.metric.enclosure === enclosure && x.metric.bay === r.metric.bay)
        const sameBay = (x: PromInstantResult) => x.metric.enclosure === enclosure && x.metric.bay === r.metric.bay
        const pd = ofInst(raidPd, inst).find(sameBay)
        // a new disk not yet in the SMART data: take the model from the controller
        const disk = !s && pd?.metric.model ? { ...base, model: pd.metric.model } : base
        return { bay, disk: { ...disk, bay, blockDevice: dev, sesOk: okRow ? okRow.value[1] === '1' : true, raidState: pd?.metric.state ?? null, rebuildPct: n(ofInst(raidRb, inst).find(sameBay)), ...ioOf(inst, dev) } }
      })
      .sort((a, b) => a.bay - b.bay)

  // ── servers ──
  const servers: HwServer[] = srvE.map(({ entry, tpl }) => {
    const inst = instOf(entry)
    const job = jobOf(entry)
    // BMC: this server's rows — by job and, if set, by the exporter instance (metrics.ipmiInstance).
    // If several servers share one job without ipmiInstance, only the first gets the readings — otherwise they would be doubled.
    const ipmiInst = entry.metrics?.ipmiInstance
    const sharedJob = !ipmiInst && srvE.findIndex((x) => jobOf(x.entry) === job && !x.entry.metrics?.ipmiInstance) !== srvE.findIndex((x) => x.entry === entry)
    const ofJob = (rows: PromInstantResult[]) => (sharedJob ? [] : rows.filter((r) => (!r.metric.job || r.metric.job === job) && (!ipmiInst || r.metric.instance === ipmiInst)))
    const fanState = new Map(ofJob(ipmiFanSt).map((r) => [r.metric.id, r.value[1]]))
    const amps = ofJob(ipmiA).sort((a, b) => Number(a.metric.id) - Number(b.metric.id))
    const volts = ofJob(ipmiV).sort((a, b) => Number(a.metric.id) - Number(b.metric.id))
    const watts = ofJob(ipmiW)
    const myPhys = ofInst(phys, inst)
    for (const r of ofInst(seedRows?.[0] ?? [], inst)) links.seed(`sas:${entry.device}`, r.metric.port, Number(r.value[1]) * 1000)
    const sasPorts = Array.from(new Set(myPhys.map((r) => r.metric.port))).sort().map((port) => {
      const lanes = myPhys.filter((r) => r.metric.port === port)
      const up = lanes.filter((r) => (n(r) ?? 0) > 0)
      return { port, lanes: lanes.length, lanesUp: up.length, gbit: up.length ? Math.max(...up.map((r) => n(r) ?? 0)) : 0, lostSince: links.see(`sas:${entry.device}`, port, up.length > 0) }
    })
    const c = n(firstOf(cpu, inst))
    const m = n(firstOf(mem, inst))
    const id = ofInst(bmcLan, inst)[0]
    const prefix = tpl.kind === 'server' ? tpl.back.nics.prefix : 'eth'
    return {
      key: entry.device,
      bays: entry.metrics?.enclosure ? buildBays(entry.metrics.enclosure, inst) : [],
      fans: ofJob(ipmiFan)
        .sort((a, b) => Number(a.metric.id) - Number(b.metric.id))
        .map((r) => ({
          name: (r.metric.name ?? '').replace(/^FAN MOD /, '').replace(/ RPM$/, ''),
          rpm: n(r) ?? 0,
          ok: (fanState.get(r.metric.id) ?? '0') === '0',
        })),
      psus: amps.map((a, i) => {
        const av = n(a) ?? 0
        const vv = n(volts[i]) ?? 0
        return { n: i + 1, amps: av, volts: vv, watts: Math.round(av * vv) }
      }),
      ambientC: n(ofJob(ipmiT)[0]),
      watts: n(watts.find((r) => /system level|total|pwr consumption/i.test(r.metric.name ?? '')) ?? watts[0]),
      powerOn: ofJob(chassis).length ? ofJob(chassis)[0].value[1] === '1' : null,
      cpuPct: c === null ? null : Math.round(c * 1000) / 10,
      memPct: m === null ? null : Math.round(m * 1000) / 10,
      sda: ioOf(inst, entry.metrics?.sysDisk ?? 'sda'),
      nics: (entry.metrics?.nics ?? []).map((dev, i) => {
        const by = (rows: PromInstantResult[]) => firstOf(rows, inst, (r) => r.metric.device === dev)
        const sp = n(by(nicSpeed))
        const nicUpNow = by(nicUp)?.value[1] === '1'
        return {
          dev, label: `${prefix}${i + 1}`, up: nicUpNow, lostSince: links.see(`nic:${entry.device}`, dev, nicUpNow, LINK_TTL_MS),
          speedMbps: sp !== null && sp > 0 ? Math.round((sp * 8) / 1e6) : null,
          rxBps: n(by(nicRx)) ?? 0,
          txBps: n(by(nicTx)) ?? 0,
          mac: by(nicInfo)?.metric.address ?? null,
        }
      }),
      bmc: id ? { ip: id.metric.ip, reachable: id.value[1] === '1', nicMode: id.metric.nic_mode ?? '' } : null,
      raid: entry.metrics?.enclosure ? ofInst(raidVd, inst).filter((r) => r.metric.enclosure === entry.metrics?.enclosure).map((r) => ({ vd: r.metric.vd, level: r.metric.level, state: r.metric.state })) : [],
      sas: {
        hba: (entry.cards ?? []).find((x) => (x.sasPorts ?? 0) > 0)?.name ?? 'SAS HBA',
        ports: sasPorts,
        expanders: n(firstOf(exps, inst)) ?? 0,
      },
    }
  })

  // ── shelves ──
  const defaultSrv = srvE.find((x) => (x.entry.cards ?? []).some((c) => (c.sasPorts ?? 0) > 0)) ?? srvE[0]
  const shelves: HwShelf[] = shelfE.map(({ entry, tpl }) => {
    const parent = srvE.find((x) => x.entry.device === entry.attachedTo) ?? defaultSrv
    const inst = entry.metrics?.instance || (parent ? instOf(parent.entry) : fallbackInst)
    const enc = entry.metrics?.enclosure ?? ''
    const mine = (rows: PromInstantResult[]) => ofInst(rows, inst).filter((r) => !r.metric.enclosure || r.metric.enclosure === enc)
    for (const r of mine(seedRows?.[1] ?? [])) links.seed(`iom:${entry.device}`, r.metric.module, Number(r.value[1]) * 1000)
    const shelfTemps = mine(temps).map((r) => ({ sensor: r.metric.sensor, celsius: n(r) ?? 0 })).sort((a, b) => a.sensor.localeCompare(b.sensor))
    const poolRow = entry.pool ? ofInst(pool, inst).find((r) => r.metric.zpool === entry.pool) : undefined
    return {
      key: entry.device,
      attachedTo: parent?.entry.device ?? null,
      bays: enc ? buildBays(enc, inst) : [],
      psus: mine(psuOk).map((r) => ({ psu: Number(r.metric.psu), ok: r.value[1] === '1' })).sort((a, b) => a.psu - b.psu),
      fans: mine(fanOk)
        .map((r) => ({
          fan: Number(r.metric.fan),
          ok: r.value[1] === '1',
          rpm: n(mine(fanRpm).find((x) => x.metric.fan === r.metric.fan)),
        }))
        .sort((a, b) => a.fan - b.fan),
      temps: shelfTemps,
      maxTempC: shelfTemps.length ? Math.max(...shelfTemps.map((t) => t.celsius)) : null,
      // modules from the shelf template are always shown: one that does not answer stays on the diagram (red if the link was recent)
      ioModules: (() => {
        const seen = new Map(mine(iom).map((r) => [r.metric.module, r.value[1] === '1']))
        const expected = tpl.kind === 'shelf' ? tpl.back.ioModules : []
        const names = Array.from(new Set([...expected, ...Array.from(seen.keys())])).sort((a, b) => a.localeCompare(b))
        return names.map((module) => {
          const present = seen.has(module)
          const via = mine(iom).find((r) => r.metric.module === module)?.metric.hba_port || null
          return { module, ok: seen.get(module) ?? false, present, lostSince: links.see(`iom:${entry.device}`, module, present), hbaPort: via }
        })
      })(),
      pool: { name: entry.pool ?? '', state: poolRow?.metric.state ?? null },
    }
  })

  // ── switches: rows are selected by the switch label (rack[].metrics.switch); a single switch without a label takes everything ──
  const switches: HwSwitch[] = swE.map(({ entry }) => {
    const label = entry.metrics?.switch
    const mine = (rows: PromInstantResult[]) => rows.filter((r) => (label ? r.metric.switch === label : swE.length === 1))
    const up = mine(swUp)
    return {
      key: entry.device,
      name: entry.title ?? site.devices.find((d) => d.id === entry.device)?.name ?? entry.device,
      up: up.length ? up[0].value[1] === '1' : null,
      uptimeSec: n(mine(swUptime)[0]),
      ports: mine(swPortUp)
        .map((r) => {
          const port = r.metric.port
          const by = (rows: PromInstantResult[], dir?: string) => n(mine(rows).find((x) => x.metric.port === port && (!dir || x.metric.dir === dir))) ?? 0
          return {
            port: Number(port),
            up: r.value[1] === '1',
            lostSince: links.see(`sw:${entry.device}`, port, r.value[1] === '1', LINK_TTL_MS),
            speedMbps: by(swSpeed),
            rxBps: by(swBytes, 'in'),
            txBps: by(swBytes, 'out'),
            errors: Math.round(by(swErr)),
            macs: by(swMacs),
            peers: mine(swFdb).filter((x) => x.metric.port === port).map((x) => KNOWN_MAC[x.metric.mac.toLowerCase()] ?? x.metric.mac),
            devices: mine(swFdb).filter((x) => x.metric.port === port).map((x) => ({
              mac: x.metric.mac, known: KNOWN_MAC[x.metric.mac.toLowerCase()] ?? null,
              name: x.metric.name ?? '', ip: x.metric.ip ?? '', vendor: x.metric.vendor ?? '',
            })),
          }
        })
        .sort((a, b) => a.port - b.port),
    }
  })

  if (seedRows) links.seedDone()
  await links.flush()

  const probeOk = new Map(probes.map((r) => [r.metric.instance, r.value[1] === '1']))
  const probeRtt = new Map(rtt.map((r) => [r.metric.instance, n(r) ?? 0]))

  // how much of everything was found per device — in /api/metrics (cmd_hardware_items)
  metrics.hardwareItems.reset()
  const put = (kind: string, device: string, item: string, v: number) => metrics.hardwareItems.set({ kind, device, item }, v)
  for (const x of servers) {
    put('server', x.key, 'bays', x.bays.length); put('server', x.key, 'disks', x.bays.filter((b) => b.disk).length)
    put('server', x.key, 'nics', x.nics.length); put('server', x.key, 'fans', x.fans.length)
    put('server', x.key, 'psus', x.psus.length); put('server', x.key, 'sas_ports', x.sas.ports.length)
  }
  for (const x of shelves) {
    put('shelf', x.key, 'bays', x.bays.length); put('shelf', x.key, 'disks', x.bays.filter((b) => b.disk).length)
    put('shelf', x.key, 'fans', x.fans.length); put('shelf', x.key, 'psus', x.psus.length); put('shelf', x.key, 'io_modules', x.ioModules.length)
  }
  for (const x of switches) { put('switch', x.key, 'ports', x.ports.length); put('switch', x.key, 'ports_up', x.ports.filter((p) => p.up).length) }

  return {
    servers,
    shelves,
    switches,
    peerNames: Object.fromEntries(site.devices.map((d) => [d.id, d.name])),
    hostPeer: site.devices.find((d) => d.kind === 'server')?.id ?? null,
    net: NET.map((d) => ({ ...d, ok: probeOk.get(d.ip) ?? null, rttMs: probeRtt.has(d.ip) ? Math.round((probeRtt.get(d.ip) as number) * 10000) / 10 : null })),
  }
}
