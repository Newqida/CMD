// The gateway module — gateway: nginx-exporter, nginx logs in Loki, links between gateway networks and containers/VMs.
import type { ModuleCollector } from '../types'
import { collectGateway } from '@/lib/collect/collectors/monitoring'
import { collectNetLinks } from '@/lib/collect/collectors/network'

const collectors: ModuleCollector[] = [
  { name: 'netlinks', level: 'normal', storeKey: 'normal.netlinks', run: collectNetLinks, intervalMs: 15_000 },
  { name: 'gateway', level: 'slow', storeKey: 'slow.gateway', run: collectGateway },
]
export default collectors
