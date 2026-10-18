// The cloudflare module — DNS records for the domain list on the Architecture page.
// Zone analytics (Domain tab) are fetched by the tab itself through /api/cloudflare/*.
import type { ModuleCollector } from '../types'
import { collectDnsNames } from '@/lib/collect/collectors/slow'

const collectors: ModuleCollector[] = [
  { name: 'dns-names', level: 'slow', storeKey: 'slow.dnsNames', run: collectDnsNames },
]
export default collectors
