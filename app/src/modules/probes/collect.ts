// The probes module — site availability and certificate expiry through blackbox_exporter.
import type { ModuleCollector } from '../types'
import { collectProbes } from '@/lib/collect/collectors/monitoring'

const collectors: ModuleCollector[] = [
  { name: 'probes', level: 'normal', storeKey: 'normal.probes', run: collectProbes, intervalMs: 15_000 },
]
export default collectors
