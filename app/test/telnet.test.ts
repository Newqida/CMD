// The console of a switch over telnet: its protocol bytes never reach the screen, and what is typed never turns into them.
import { describe, expect, it } from 'vitest'
import { hostOf } from '@/lib/terminal/console'

// the terminal is a service of its own, outside of what the image of the app is built from
const { Telnet } = await import(/* @vite-ignore */ new URL('../../terminal/telnet.js', import.meta.url).href) as { Telnet: new (send: (b: Buffer) => void, show: (b: Buffer) => void) => { feed(b: Buffer): void; type(b: Buffer): void; resize(cols: number, rows: number): void } }

const start = () => {
  const sent: number[][] = [], shown: string[] = []
  const t = new Telnet((b: Buffer) => sent.push([...b]), (b: Buffer) => shown.push(b.toString('latin1')))
  return { t, sent, shown }
}

describe('telnet', () => {
  it('commands are taken out of the text wherever the packet was cut', () => {
    const { t, shown, sent } = start()
    t.feed(Buffer.from([72, 105, 255])); t.feed(Buffer.from([251])); t.feed(Buffer.from([1, 33, 255, 255]))
    expect(shown.join('')).toBe('Hi!\xff')
    expect(sent).toEqual([[255, 253, 1]])
  })
  it('an offer is answered once, an unknown one refused', () => {
    const { t, sent } = start()
    t.feed(Buffer.from([255, 251, 3, 255, 251, 3, 255, 253, 39, 255, 251, 200]))
    expect(sent).toEqual([[255, 253, 3], [255, 252, 39], [255, 254, 200]])
  })
  it('the kind of terminal and the size of the window are told when asked for', () => {
    const { t, sent } = start()
    t.resize(120, 40)
    expect(sent).toEqual([])
    t.feed(Buffer.from([255, 253, 31, 255, 250, 24, 1, 255, 240]))
    expect(sent).toEqual([[255, 251, 31], [255, 250, 31, 0, 120, 0, 40, 255, 240], [255, 250, 24, 0, ...Buffer.from('xterm'), 255, 240]])
    t.resize(255, 24)
    expect(sent.at(-1)).toEqual([255, 250, 31, 0, 255, 255, 0, 24, 255, 240])
  })
  it('Enter and a byte that looks like a command are wrapped', () => {
    const { t, sent } = start()
    t.type(Buffer.from([97, 13, 255]))
    expect(sent).toEqual([[97, 13, 0, 255, 255]])
  })
})

describe('where the console is', () => {
  it('the port of SNMP is not the port of the console', () => {
    expect(['10.0.0.2', '10.0.0.2:1161', 'sw.lan:161', '[fd00::2]:161', 'fd00::2'].map(hostOf)).toEqual(['10.0.0.2', '10.0.0.2', 'sw.lan', 'fd00::2', 'fd00::2'])
  })
})
