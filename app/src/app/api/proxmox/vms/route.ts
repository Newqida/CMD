import { getNodes, getAllVMsDetailed } from '@/lib/proxmox'
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { withMetrics } from '@/lib/metrics'

// Кешируем результат на 30 секунд:
// - первый запрос -> ~2s (реальный вызов Proxmox API)
// - последующие в течение 30s -> ~5ms (из памяти)
// Polling Dashboard каждые 15s = почти всегда hit
const getCachedProxmoxData = unstable_cache(
  async (node: string) => {
    const [vms, nodes] = await Promise.all([
      getAllVMsDetailed(node),
      getNodes(),
    ])
    return { vms, nodes }
  },
  ['proxmox-vms-v1'],     // ключ кеша (меняем версию -> сброс кеша)
  {
    revalidate: 30,
    tags: ['proxmox'],     // для ручной инвалидации через revalidateTag('proxmox')
  }
)

export const GET = withMetrics('/api/proxmox/vms', async () => {
  const node = process.env.PROXMOX_NODE ?? ''
  const data = await getCachedProxmoxData(node)
  return NextResponse.json(data, {
    headers: {
      'Cache-Control': 'public, max-age=10, s-maxage=30, stale-while-revalidate=60',
    },
  })
})
