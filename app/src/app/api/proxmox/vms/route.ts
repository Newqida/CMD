import { getNodes, getAllVMsDetailed } from '@/lib/proxmox'
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { withMetrics } from '@/lib/metrics'

// Cache the result for 30 seconds:
// - first request -> ~2s (a real Proxmox API call)
// - the following ones within 30s -> ~5ms (from memory)
// Dashboard polling every 15s = almost always a hit
const getCachedProxmoxData = unstable_cache(
  async (node: string) => {
    const [vms, nodes] = await Promise.all([
      getAllVMsDetailed(node),
      getNodes(),
    ])
    return { vms, nodes }
  },
  ['proxmox-vms-v1'],     // cache key (change the version -> cache reset)
  {
    revalidate: 30,
    tags: ['proxmox'],     // for manual invalidation via revalidateTag('proxmox')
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
