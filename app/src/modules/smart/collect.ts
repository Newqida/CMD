// The smart module — disk health through smartctl_exporter.
import type { ModuleCollector } from '../types'
import { collectSmart } from '@/lib/collect/collectors/monitoring'

const collectors: ModuleCollector[] = [
  { name: 'smart', level: 'normal', storeKey: 'normal.smart', run: collectSmart, intervalMs: 15_000 },
]
export default collectors
