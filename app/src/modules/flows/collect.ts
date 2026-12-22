// The flows module — "who → whom → port" through the gateway (flow-exporter, conntrack).
import type { ModuleCollector } from '../types'
import { collectFlows } from '@/lib/collect/collectors/flows'

const collectors: ModuleCollector[] = [
  { name: 'flows', level: 'normal', storeKey: 'normal.flows', run: collectFlows, intervalMs: 15_000 },
]
export default collectors
