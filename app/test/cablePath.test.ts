import { describe, expect, it } from 'vitest'
import { otherSide, pathFrom, type PathPort } from '@/lib/registry/cablePath'

const dev = (id: number, name: string, role: string) => ({ id, name, role })
const srv = dev(1, 'r630', 'server'), pp = dev(2, 'patch', 'patch'), sw = dev(3, 'switch', 'switch')
const p = (id: number, name: string, device: PathPort['device']): PathPort => ({ id, name, device })
const ports = [p(1, 'eno1', srv), p(2, 'rear5', pp), p(3, 'port5', pp), p(4, 'port12', sw), p(5, 'port6', pp)]

describe('a connection through a patch panel', () => {
  it('knows the two sides of a port', () => {
    expect(otherSide('port5')).toBe('rear5')
    expect(otherSide('rear12')).toBe('port12')
    expect(otherSide('eno1')).toBeNull()
  })
  it('goes on to what is behind the panel', () => {
    const cables = [{ aInterfaceId: 1, bInterfaceId: 2 }, { aInterfaceId: 4, bInterfaceId: 3 }]
    expect(pathFrom(1, ports, cables).map((x) => x.id)).toEqual([2, 3, 4])
    expect(pathFrom(4, ports, cables).map((x) => x.id)).toEqual([3, 2, 1])
  })
  it('ends at the panel when nothing is behind it', () => {
    expect(pathFrom(1, ports, [{ aInterfaceId: 1, bInterfaceId: 2 }]).map((x) => x.id)).toEqual([2, 3])
    expect(pathFrom(1, ports, [])).toEqual([])
  })
  it('does not run in a circle', () => {
    expect(pathFrom(2, ports, [{ aInterfaceId: 2, bInterfaceId: 3 }]).map((x) => x.id)).toEqual([3])
  })
})
