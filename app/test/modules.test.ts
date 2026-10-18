// The module registry (src/modules/<id>/) and the module names used in code must agree.
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { MODULE_COLLECTORS } from '@/modules'
import { MODULE_DEFS } from '@/modules/defs'
import { MODULES } from '@/lib/inventory'

const DIR = path.resolve(__dirname, '../src/modules')

describe('modules', () => {
  it('every module folder is registered and every registered module is in MODULES', () => {
    const folders = fs.readdirSync(DIR).filter((d) => fs.existsSync(path.join(DIR, d, 'module.json'))).sort()
    expect(MODULE_DEFS.map((m) => m.id).sort()).toEqual(folders)
    expect([...MODULES].sort()).toEqual(folders)
  })

  it('module.json files are complete and consistent', () => {
    for (const m of MODULE_DEFS) {
      expect(m.install, m.id).toBeTruthy()
      expect(m.hint, m.id).toBeTruthy()
      expect(Array.isArray(m.env), m.id).toBe(true)
      expect(m.needsPrometheus, m.id).toBe(m.check !== null)
    }
  })

  it('collectors have unique names and store keys of a known level', () => {
    const names = MODULE_COLLECTORS.map((c) => c.name)
    expect(new Set(names).size).toBe(names.length)
    for (const c of MODULE_COLLECTORS) expect(c.storeKey.startsWith(`${c.level}.`) || c.storeKey.split('.')[0] in { fast: 1, normal: 1, ipmi: 1, slow: 1 }, c.name).toBe(true)
  })
})
