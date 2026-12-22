import { expect, it } from 'vitest'
import { answerTime, pingMetrics } from '@/lib/pinger'

it('reads the average answer, and nothing where nobody answered', () => {
  expect(answerTime('3 packets transmitted, 3 received, 0% packet loss, time 401ms\nrtt min/avg/max/mdev = 1.932/3.009/4.087/1.077 ms\n')).toBeCloseTo(0.003009)
  expect(answerTime('3 packets transmitted, 0 received, 100% packet loss, time 401ms\n\n')).toBeNull()
})

it('a device that is silent is told as such, without a time', () => {
  const out = pingMetrics([{ target: '10.0.0.1', device: 'the "hub"', deviceId: 8, sec: 0.002 }, { target: '10.0.0.2', device: 'b', deviceId: 9, sec: null }])
  expect(out).toContain('probe_success{job="blackbox-icmp-cmd",instance="10.0.0.1",device="the \\"hub\\"",device_id="8",check_type="icmp"} 1')
  expect(out).toContain('device_id="8",check_type="icmp"} 0.002')
  expect(out).toMatch(/probe_success\{[^}]*10\.0\.0\.2[^}]*\} 0\n/)
  expect(out).not.toMatch(/probe_duration_seconds\{[^}]*10\.0\.0\.2/)
})
