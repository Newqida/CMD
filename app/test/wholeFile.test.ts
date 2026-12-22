import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readJson, writeWhole } from '@/lib/wholeFile'

let dir = ''
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'whole-')); vi.resetModules() })
afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }) })

it('a reader never meets half of a file that is written over and over', async () => {
  const f = join(dir, 'a.json'), big = JSON.stringify({ x: 'y'.repeat(400_000) })
  await writeWhole(f, big)
  let writing = true
  const writer = (async () => { for (let i = 0; i < 60; i++) await writeWhole(f, big); writing = false })()
  let read = 0
  while (writing) { expect(await readJson(f)).not.toBeNull(); read++ }
  await writer
  expect(read).toBeGreaterThan(0)
  expect(await readdir(dir)).toEqual(['a.json'])
})

it('an empty or broken file is nothing, not an error', async () => {
  await writeFile(join(dir, 'e.json'), '')
  expect(await readJson(join(dir, 'e.json'))).toBeNull()
  expect(await readJson(join(dir, 'none.json'))).toBeNull()
})

it('one empty snapshot does not take the other servers with it', async () => {
  vi.stubEnv('SNAPSHOTS_DIR', dir)
  const { readSnapshots } = await import('@/lib/registry/snapshot')
  await writeFile(join(dir, 'empty.json'), '')
  await writeFile(join(dir, 'good.json'), JSON.stringify({ version: 4, capturedAt: new Date().toISOString(), host: { hostname: 'good' }, interfaces: [], disks: [] }))
  expect((await readSnapshots()).map((s) => s.host.hostname)).toEqual(['good'])
})
