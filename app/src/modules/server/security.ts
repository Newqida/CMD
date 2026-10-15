// Модуль security — баны fail2ban и отказы файрвола (fail2ban_exporter, журнал в Loki).
import type { ModuleCollector } from './types'
import { collectSecurity } from '@/lib/collect/collectors/network'

const collectors: ModuleCollector[] = [
  { name: 'security', level: 'slow', storeKey: 'slow.security', run: collectSecurity },
]
export default collectors
