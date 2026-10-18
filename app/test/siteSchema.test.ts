// Site editor validation (lib/site/schema.ts): what a section accepts, how it is normalised, what it refuses.
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { SECTIONS, validateSection, type Section } from '@/lib/site/schema'
import { MODULES } from '@/lib/inventory'

const templates = fs.readdirSync(path.resolve(__dirname, '../src/devices/templates')).map((f) => f.replace(/\.json$/, ''))
const ctx = { modules: MODULES, templates }
const ok = (s: Section, v: unknown) => {
  const r = validateSection(s, v, ctx)
  if ('error' in r) throw new Error(r.error)
  return r.value as never
}
const err = (s: Section, v: unknown) => {
  const r = validateSection(s, v, ctx)
  return 'error' in r ? r.error : null
}

describe('site.example.json', () => {
  const example = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../site.example.json'), 'utf8'))
  for (const s of SECTIONS) {
    if (example[s] === undefined) continue
    it(`section ${s} passes validation`, () => {
      expect(err(s, example[s])).toBeNull()
    })
  }
})

describe('modules', () => {
  it('accepts known modules with booleans', () => {
    expect(ok('modules', { ipmi: true, smart: false })).toEqual({ ipmi: true, smart: false })
  })
  it('refuses unknown modules and non-booleans', () => {
    expect(err('modules', { nosuch: true })).toMatch(/unknown module/)
    expect(err('modules', { ipmi: 'yes' })).toMatch(/true or false/)
  })
})

describe('services', () => {
  it('normalises the domain and fills the title', () => {
    const v = ok('services', [{ domain: 'Grafana.Example.ORG', backend: { kind: 'guest', vmid: '110', port: 3000 } }]) as { domain: string; title: string; backend: unknown }[]
    expect(v[0]).toMatchObject({ domain: 'grafana.example.org', title: 'grafana.example.org', backend: { kind: 'guest', vmid: 110, port: 3000 } })
  })
  it('refuses bad domains, duplicates, ports and backends', () => {
    expect(err('services', [{ domain: 'localhost', backend: { kind: 'static' } }])).toMatch(/not a domain/)
    expect(err('services', [{ domain: 'a.org', backend: { kind: 'static' } }, { domain: 'A.org', backend: { kind: 'static' } }])).toMatch(/twice/)
    expect(err('services', [{ domain: 'a.org', backend: { kind: 'host', port: 70000 } }])).toMatch(/port/)
    expect(err('services', [{ domain: 'a.org', backend: { kind: 'guest', port: 80 } }])).toMatch(/vmid/)
    expect(err('services', [{ domain: 'a.org', backend: { kind: 'ftp' } }])).toMatch(/backend kind/)
  })
})

describe('devices', () => {
  it('lower-cases MACs and drops empty fields', () => {
    const v = ok('devices', [{ id: 'sw1', kind: 'switch', macs: ['AA:BB:CC:DD:EE:FF', ''], ip: '' }]) as Record<string, unknown>[]
    expect(v[0]).toEqual({ id: 'sw1', kind: 'switch', name: 'sw1', macs: ['aa:bb:cc:dd:ee:ff'] })
  })
  it('refuses bad ids, kinds, MACs and duplicates', () => {
    expect(err('devices', [{ id: 'has space', kind: 'pc' }])).toMatch(/letters, digits/)
    expect(err('devices', [{ id: 'x', kind: 'toaster' }])).toMatch(/unknown kind/)
    expect(err('devices', [{ id: 'x', kind: 'pc', macs: ['aa:bb'] }])).toMatch(/not a MAC/)
    expect(err('devices', [{ id: 'x', kind: 'pc' }, { id: 'x', kind: 'pc' }])).toMatch(/twice/)
  })
})

describe('rack', () => {
  const tpl = templates[0]
  it('keeps only non-empty metrics and checks attachedTo', () => {
    const v = ok('rack', [{ device: 'srv', template: tpl, metrics: { instance: ' 10.0.0.1:9100 ', nics: ['eno1', ''], sysDisk: '' } }]) as Record<string, unknown>[]
    expect(v[0]).toEqual({ device: 'srv', template: tpl, metrics: { instance: '10.0.0.1:9100', nics: ['eno1'] } })
    expect(err('rack', [{ device: 'shelf', template: tpl, attachedTo: 'nobody' }])).toMatch(/attachedTo/)
  })
  it('refuses unknown templates', () => {
    expect(err('rack', [{ device: 'srv', template: 'no-such-template' }])).toMatch(/not found/)
  })
})

describe('customTiles, electricity, stack, portNames', () => {
  it('validates tiles', () => {
    expect(ok('customTiles', [{ title: 'Up', query: 'up', warn: '5' }])).toEqual([{ title: 'Up', query: 'up', unit: '', warn: 5 }])
    expect(err('customTiles', [{ title: 'Up', query: '' }])).toMatch(/query is required/)
    expect(err('customTiles', Array.from({ length: 25 }, () => ({ title: 't', query: 'up' })))).toMatch(/at most 24/)
  })
  it('accepts a decimal comma in the electricity price', () => {
    expect(ok('electricity', { price: '0,31', currency: 'EUR' })).toEqual({ price: 0.31, currency: 'EUR' })
    expect(err('electricity', { price: -1 })).toMatch(/0\.\.100/)
  })
  it('stack keeps only positive ids, portNames only valid ports', () => {
    expect(ok('stack', { cmdVmid: 140, grafanaVmid: 0 })).toEqual({ cmdVmid: 140 })
    expect(ok('portNames', { '8006': 'Proxmox' })).toEqual({ '8006': 'Proxmox' })
    expect(err('portNames', { '0': 'x' })).toMatch(/not a port/)
  })
})

describe('gateway', () => {
  it('accepts user@host', () => {
    expect(ok('gateway', { vmid: 100, sshHost: 'root@192.0.2.10' })).toMatchObject({ vmid: 100, sshHost: 'root@192.0.2.10' })
    expect(ok('gateway', { sshHost: '' })).toMatchObject({ vmid: 0, sshHost: '' })
  })
  it('refuses an ssh option disguised as the host', () => {
    expect(err('gateway', { sshHost: '-oProxyCommand=touch /tmp/x' })).toMatch(/sshHost/)
    expect(err('gateway', { sshHost: 'root@host;id' })).toMatch(/sshHost/)
  })
})
