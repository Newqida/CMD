import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/collect/prom', () => ({ query: vi.fn(async () => []) }))
import { buildFlows, guestIps } from '@/lib/guestFlows'
import { exporterLines } from '@/lib/sourceReadings'

describe('guestIps', () => {
  it('takes static addresses of containers and cloud-init VMs, not DHCP', () => {
    expect(guestIps({ net0: 'name=eth0,bridge=vmbr0,hwaddr=AA:BB:CC:DD:EE:FF,ip=10.0.0.5/24,gw=10.0.0.1', net1: 'name=eth1,ip=dhcp', ipconfig0: 'ip=10.0.1.7/24,gw=10.0.1.1', cores: 2 }))
      .toEqual(['10.0.0.5', '10.0.1.7'])
    expect(guestIps({ net0: 'virtio=AA:BB:CC:DD:EE:FF,bridge=vmbr0' })).toEqual([])
    expect(guestIps(null)).toEqual([])
  })
})

describe('buildFlows', () => {
  it('adds both directions of a connection and names the peer', () => {
    const m = (dir: string) => ({ src: '10.0.0.5', dst: '10.0.0.1', dport: '443', proto: 'tcp', dir })
    const rows = buildFlows([{ metric: m('out'), value: [0, '10'] }], [{ metric: m('out'), value: [0, '2000'] }, { metric: m('in'), value: [0, '5000'] }], 'dst',
      (id) => ({ id, kind: 'guest', name: 'gw', vmid: 100, vlan: null }))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ bytes24h: 7000, sentBytes24h: 2000, recvBytes24h: 5000, nowBps: 10, peer: { name: 'gw' } })
  })
})

describe('exporterLines', () => {
  it('keeps CMD samples with their labels and drops the rest', () => {
    const lines = exporterLines('cmd_flow_bytes_total{src="10.0.0.5",dst="10.0.0.1",dport="53",proto="udp",dir="out"} 42\nnode_load1 1\ncmd_flow_flows 3 1700000000000\ncmd_bad{a="b"} NaN\n# HELP x\n')
    expect(lines).toEqual([
      { name: 'cmd_flow_bytes_total', labels: { src: '10.0.0.5', dst: '10.0.0.1', dport: '53', proto: 'udp', dir: 'out' }, value: 42 },
      { name: 'cmd_flow_flows', labels: {}, value: 3 },
    ])
  })
})
