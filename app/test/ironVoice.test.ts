import { describe, expect, test } from 'vitest'
import { oneVoice, sensorName, voiceOf } from '@/lib/ironVoice'
import { bestWay } from '@/lib/fanControl'
import { listens, updateState } from '@/lib/agentUpdate'

const row = (host: string, name: string, source?: string, via?: string) => ({ metric: { cmd_host: host, name, ...(source ? { cmd_source: source, cmd_via: via ?? 'redfish' } : {}) }, value: [0, '1'] as [number, string] })

describe('one figure, one voice', () => {
  test('the controller is shown and the system is not, server by server', () => {
    const got = oneVoice([row('a', 'Fan1'), row('a', 'Fan1', 's1'), row('b', 'Fan1'), row('b', 'Fan2')])
    expect(got.map((r) => `${r.metric.cmd_host} ${r.metric.name} ${r.metric.cmd_source ?? '-'}`)).toEqual(['a Fan1 s1', 'b Fan1 -', 'b Fan2 -'])
  })
  test('what the machine asks its own controller comes last', () => {
    expect(oneVoice([row('a', 'T', 's9', 'local'), row('a', 'T')]).map((r) => r.metric.cmd_source)).toEqual([undefined])
    expect(oneVoice([row('a', 'T', 's9', 'local'), row('a', 'T', 's1', 'ipmi')]).map((r) => r.metric.cmd_source)).toEqual(['s1'])
    expect(voiceOf(row('a', 'T', 's9', 'local'))).toBe('system')
  })
  test('one sensor has one name whichever way it is read', () => {
    expect(['System Board Fan1A', 'Fan1A', 'System Board Inlet Temp'].map(sensorName)).toEqual(['Fan1A', 'Fan1A', 'Inlet Temp'])
  })
})

describe('the way to the fans', () => {
  const way = (id: string, address: string, state?: string, fansOn = false, status = 'ok') => ({ row: { id, address, status, fansOn, fansPercent: 0, fansSetAt: null, collector: { hostname: 'c', name: null } }, last: state ? { state, percent: 0, floor: false, detail: '' } as never : undefined })
  test('one that works, from inside first; one that is on stays', () => {
    expect(bestWay([way('net', '10.0.0.1', 'ready'), way('in', 'local:x', 'ready')])?.row.id).toBe('in')
    expect(bestWay([way('net', '10.0.0.1', 'manual', true), way('in', 'local:x', 'ready')])?.row.id).toBe('net')
    expect(bestWay([way('net', '10.0.0.1', 'ready'), way('in', 'local:x', 'unsupported')])?.row.id).toBe('net')
    expect(bestWay([way('net', '10.0.0.1', 'manual', true, 'no-answer'), way('in', 'local:x', 'ready')])?.row.id).toBe('in')
  })
})

describe('an update asked for in CMD', () => {
  test('only an agent that listens is offered the button', () => {
    expect(listens({ version: '0.6.0', revision: 'x' })).toBe(false)
    expect(listens({ version: '0.10.0', revision: 'x' })).toBe(true)
    expect(listens({ version: '0.7.0', revision: null })).toBe(false)
  })
  test('it is over when the server has the set, late after a quarter of an hour, forgotten after a day', () => {
    const at = new Date(0), ask = { revision: 'old', updateTo: 'new', updateAskedAt: at }
    expect(updateState(ask, 60_000)).toBe('asked')
    expect(updateState(ask, 20 * 60_000)).toBe('slow')
    expect(updateState(ask, 25 * 3600_000)).toBe('none')
    expect(updateState({ ...ask, revision: 'new' }, 60_000)).toBe('none')
  })
})
