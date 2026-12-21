import { describe, expect, it } from 'vitest'
import { macsOf } from '@/lib/switchPage'

// who is behind a switch port is found by the addresses of a guest's network cards, as Proxmox writes them
describe('the network addresses of a guest', () => {
  it('reads a container and a virtual machine, and nothing that is not a network card', () => {
    expect(macsOf({ net0: 'name=eth0,bridge=vmbr0,hwaddr=02:AA:00:00:00:01,ip=dhcp', net1: 'virtio=02:AA:00:00:00:02,bridge=vmbr1', smbios1: 'uuid=02:AA:00:00:00:03', cores: 2 }))
      .toEqual(['02:aa:00:00:00:01', '02:aa:00:00:00:02'])
  })
  it('a guest without a card has none', () => expect(macsOf({ cores: 1 })).toEqual([]))
})
