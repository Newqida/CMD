import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentListenerUrl } from '@/lib/hubUrl'

afterEach(() => vi.unstubAllEnvs())
const env = (agent: string) => { vi.stubEnv('CMD_AGENT_URL', agent); vi.stubEnv('NEXTAUTH_URL', 'https://192.0.2.10:48443') }

describe('the listener a server is told of when it enrols', () => {
  it('inside the tunnel it is the address as set', () => {
    env('https://10.77.0.1:48100/')
    expect(agentListenerUrl(true)).toBe('https://10.77.0.1:48100')
  })
  it('a server outside the tunnel is not sent into it', () => {
    env('https://10.77.0.1:48100')
    expect(agentListenerUrl(false)).toBe('https://192.0.2.10:48100')
  })
  it('an ordinary address and none at all stay as they are', () => {
    env('https://cmd.example.com:48100')
    expect(agentListenerUrl(false)).toBe('https://cmd.example.com:48100')
    env('')
    expect(agentListenerUrl(false)).toBe('')
  })
})
