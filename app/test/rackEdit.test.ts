import { describe, expect, it } from 'vitest'
import { rackPatches, type RackRow } from '@/lib/registry/rackEdit'

const row = (o: Partial<RackRow>): RackRow => ({ id: 1, slug: 'srv', name: 'srv', templateId: 'dell', layout: null, metrics: null, ...o })
const rows = [row({}), row({ id: 2, slug: 'shelf-1', name: 'D3710', templateId: 'hpe-d3710', layout: { note: 'kept', pool: 'old' } })]
const same = [{ device: 'srv', template: 'dell', title: 'srv' }, { device: 'shelf-1', template: 'hpe-d3710', title: 'D3710', pool: 'old' }]

describe('the rack form while Inventory supplies the rack', () => {
  it('writes nothing when nothing changed', () => {
    expect(rackPatches(same, rows)).toEqual({ patches: [] })
  })
  it('puts the caption, the server and the pool on the device and keeps what it does not know', () => {
    const r = rackPatches([same[0], { ...same[1], title: 'Shelf', attachedTo: 'srv', pool: 'tank' }], rows)
    expect(r).toEqual({ patches: [{ id: 2, slug: 'shelf-1', data: { name: 'Shelf', layout: { note: 'kept', attachedTo: 'srv', pool: 'tank' } } }] })
  })
  it('an emptied field is taken off', () => {
    expect(rackPatches([same[0], { ...same[1], pool: undefined }], [rows[0], { ...rows[1], layout: { pool: 'old' } }]))
      .toEqual({ patches: [{ id: 2, slug: 'shelf-1', data: { layout: null } }] })
  })
  it('a renamed, added or missing device is said, not swallowed', () => {
    expect(rackPatches([same[0], { ...same[1], device: 'storage' }], rows)).toHaveProperty('error')
    expect(rackPatches([same[0]], rows)).toHaveProperty('error')
  })
})
