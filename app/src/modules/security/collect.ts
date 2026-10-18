// The security module — fail2ban bans and firewall drops (fail2ban_exporter, log in Loki).
import type { ModuleCollector } from '../types'
import { collectSecurity } from '@/lib/collect/collectors/network'

const collectors: ModuleCollector[] = [
  { name: 'security', level: 'slow', storeKey: 'slow.security', run: collectSecurity },
]
export default collectors
