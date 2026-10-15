// Модуль gateway — шлюз: nginx-exporter, журналы nginx в Loki, связи сетей шлюза и гостей.
import type { ModuleCollector } from './types'
import { collectGateway } from '@/lib/collect/collectors/monitoring'
import { collectNetLinks } from '@/lib/collect/collectors/network'

const collectors: ModuleCollector[] = [
  { name: 'netlinks', level: 'normal', storeKey: 'normal.netlinks', run: collectNetLinks },
  { name: 'gateway', level: 'slow', storeKey: 'slow.gateway', run: collectGateway },
]
export default collectors
