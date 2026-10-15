// Модуль cloudflare — аналитика зоны и записи DNS (для доменов на странице Architecture).
import type { ModuleCollector } from './types'
import { collectCloudflare, collectDnsNames } from '@/lib/collect/collectors/slow'

const collectors: ModuleCollector[] = [
  { name: 'cloudflare', level: 'slow', storeKey: 'slow.cloudflare', run: collectCloudflare },
  { name: 'dns-names', level: 'slow', storeKey: 'slow.dnsNames', run: collectDnsNames },
]
export default collectors
