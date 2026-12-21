// A device made in the form keeps what the person filled in as theirs: the template picked there stops the
// "which version of this model" question, and discovery does not overwrite those fields later.
import { describe, it, expect, vi } from 'vitest'
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
import { manualOnCreate } from '@/lib/registry/store'
import { parseFields } from '@/lib/registry/fields'

describe('manualOnCreate', () => {
  it('counts the template and the place a person gave', () => {
    const r = parseFields('device', { name: 'workstation', slug: 'workstation', templateId: 'dell-poweredge-r630-10sff', rackId: 2, positionU: 2 }, false)
    const got = manualOnCreate('device', r.data ?? {})
    expect(got).toEqual(expect.arrayContaining(['name', 'templateId', 'rackId', 'positionU']))
    expect(got).not.toContain('serial')
  })
  it('leaves out what was left empty, and entities nobody tracks', () => {
    expect(manualOnCreate('device', { name: 'x', templateId: '', model: null })).toEqual(['name'])
    expect(manualOnCreate('rack', { name: 'Rack' })).toEqual([])
  })
})
