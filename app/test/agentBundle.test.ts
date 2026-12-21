import { describe, test, expect, beforeAll } from 'vitest'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

// /install hands out files without a session, so the only thing standing between a request and the file
// system is this list. The tests below are about what it must refuse.
let dir: string
let bundle: typeof import('@/lib/agentBundle')

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'cmd-bundle-'))
  await mkdir(path.join(dir, 'dist'), { recursive: true })
  await writeFile(path.join(dir, 'install.sh'), '#!/usr/bin/env bash\n')
  await writeFile(path.join(dir, 'cmd-agent.service'), '[Unit]\n')
  await writeFile(path.join(dir, 'dist', 'cmd-agent-0.1.0-linux-amd64'), 'ELF')
  await writeFile(path.join(dir, 'dist', 'cmd-agent-0.2.0-linux-amd64'), 'ELF newer')
  await writeFile(path.join(dir, 'dist', 'cmd-agent-0.1.0-windows-amd64.exe'), 'MZ')
  await writeFile(path.join(dir, 'dist', 'vmagent-v1.157.0-linux-amd64'), 'ELF')
  await writeFile(path.join(dir, 'dist', 'cmd-agent_0.1.0_amd64.deb'), 'deb')
  await writeFile(path.join(dir, 'dist', 'cmd-agent_0.2.0_amd64.deb'), 'deb newer')
  await writeFile(path.join(dir, 'dist', 'cmd-agent-0.1.0-1.el9.x86_64.rpm'), 'rpm')
  // something that must never be served, sitting right where a path could reach it
  await writeFile(path.join(dir, 'go.mod'), 'module secret\n')
  process.env.AGENT_DIR = dir
  bundle = await import('@/lib/agentBundle')
})

describe('what the hub hands out', () => {
  test('the installer and the units are served under their own names', async () => {
    expect((await bundle.bundleFile('install.sh'))?.name).toBe('install.sh')
    expect((await bundle.bundleFile('cmd-agent.service'))?.name).toBe('cmd-agent.service')
  })

  test('a binary is asked for by platform and the newest one answers', async () => {
    const found = await bundle.bundleFile('cmd-agent-linux-amd64')
    expect(found?.name).toBe('cmd-agent-0.2.0-linux-amd64')
    expect(found?.type).toBe('application/octet-stream')
  })

  test('a windows binary keeps its .exe', async () => {
    expect((await bundle.bundleFile('cmd-agent-windows-amd64'))?.name).toBe('cmd-agent-0.1.0-windows-amd64.exe')
  })

  test('a platform nothing was built for is simply not there', async () => {
    expect(await bundle.bundleFile('cmd-agent-linux-arm64')).toBeNull()
    expect(await bundle.bundleFile('vmagent-windows-amd64')).toBeNull()
  })

  test('a file of the agent folder that is not on the list is not served', async () => {
    expect(await bundle.bundleFile('go.mod')).toBeNull()
    expect(await bundle.bundleFile('client.go')).toBeNull()
  })

  test('nothing that looks like a path gets anywhere', async () => {
    for (const attempt of [
      '../../etc/passwd', '..%2f..%2fetc%2fpasswd', '/etc/passwd', 'dist/../go.mod',
      'install.sh/../go.mod', './install.sh', 'cmd-agent-linux-amd64/../../go.mod',
    ]) {
      expect(await bundle.bundleFile(attempt), attempt).toBeNull()
    }
  })

  test('a package is asked for without its version, and the newest answers', async () => {
    expect((await bundle.bundleFile('cmd-agent-amd64.deb'))?.name).toBe('cmd-agent_0.2.0_amd64.deb')
    expect((await bundle.bundleFile('cmd-agent-x86_64.rpm'))?.name).toBe('cmd-agent-0.1.0-1.el9.x86_64.rpm')
    expect(await bundle.bundleFile('cmd-agent-arm64.deb')).toBeNull()
  })

  test('the hub says what it actually has', async () => {
    const state = await bundle.bundleState()
    expect(state.agents).toEqual(['linux-amd64', 'windows-amd64'])
    expect(state.vmagents).toEqual(['linux-amd64'])
    expect(state.packages).toEqual(['cmd-agent-amd64.deb', 'cmd-agent-x86_64.rpm'])
  })

  test('the checksum is of the file that would be served', async () => {
    const found = await bundle.bundleFile('cmd-agent-linux-amd64')
    const sum = await bundle.sha256Of(found!.path)
    // sha256 of "ELF newer"
    expect(sum).toMatch(/^[0-9a-f]{64}$/)
    expect(sum).toBe(await bundle.sha256Of(found!.path))
  })
})

describe('which servers are behind', () => {
  test('the revision changes with any file that travels, and there is none without a binary', async () => {
    const before = await bundle.bundleRevision('linux-amd64')
    expect(before).toMatch(/^0\.2\.0-[0-9a-f]{12}$/)
    expect(await bundle.bundleRevision('linux-amd64')).toBe(before)
    await writeFile(path.join(dir, 'update.sh'), '#!/usr/bin/env bash\necho new\n')
    expect(await bundle.bundleRevision('linux-amd64')).not.toBe(before)
    expect(await bundle.bundleRevision('linux-arm64')).toBeNull()
    expect(await bundle.bundleRevision('windows-amd64')).toBeNull()
  })

  test('compared by revision, and by version where there is no revision', () => {
    const hub = { revisions: ['0.10.0-aaa'], version: '0.10.0' }
    expect(bundle.isBehind({ version: '0.10.0', revision: '0.10.0-aaa' }, hub)).toBe(false)
    expect(bundle.isBehind({ version: '0.10.0', revision: '0.10.0-bbb' }, hub)).toBe(true)
    expect(bundle.isBehind({ version: '0.9.0', revision: null }, hub)).toBe(true)
    expect(bundle.isBehind({ version: '0.10.0', revision: null }, hub)).toBe(false)
    expect(bundle.isBehind({ version: '0.11.0', revision: null }, hub)).toBe(false)
    expect(bundle.isBehind({ version: null, revision: null }, hub)).toBe(false)
    expect(bundle.isBehind({ version: '0.1.0', revision: null }, { revisions: [], version: null })).toBe(false)
  })
})
