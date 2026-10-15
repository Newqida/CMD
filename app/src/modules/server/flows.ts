// Модуль flows — «кто → кому → порт» через шлюз (flow-exporter, conntrack).
import type { ModuleCollector } from './types'
import { collectFlows } from '@/lib/collect/collectors/flows'

const collectors: ModuleCollector[] = [
  { name: 'flows', level: 'normal', storeKey: 'normal.flows', run: collectFlows },
]
export default collectors
