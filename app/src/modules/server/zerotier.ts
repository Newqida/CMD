// Модуль zerotier — сеть и участники VPN (вкладка Network → VPN).
import type { ModuleCollector } from './types'
import { collectZerotier } from '@/lib/collect/collectors/slow'

const collectors: ModuleCollector[] = [
  { name: 'zerotier', level: 'slow', storeKey: 'slow.zerotier', run: collectZerotier },
]
export default collectors
