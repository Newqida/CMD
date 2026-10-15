// The zerotier module — VPN network and members (Network → VPN tab).
import type { ModuleCollector } from './types'
import { collectZerotier } from '@/lib/collect/collectors/slow'

const collectors: ModuleCollector[] = [
  { name: 'zerotier', level: 'slow', storeKey: 'slow.zerotier', run: collectZerotier },
]
export default collectors
