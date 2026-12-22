'use client'

// The SMART table and the temperatures of the same disks. Side by side only where the table has room for all its
// columns and enough rows to stand beside the chart; otherwise one under the other, each across the page.

import { useAggEntry } from '@/lib/useAggEntry'
import type { SmartSnapshot } from '@/lib/collect/collectors/monitoring'
import DisksCard from './DisksCard'
import DiskTempChart from './DiskTempChart'

export default function DisksHealth() {
  const smart = useAggEntry<SmartSnapshot>('normal.smart').data
  const few = (smart?.disks?.length ?? 9) < 5
  return (
    <div className={`grid grid-cols-1 gap-4 ${few ? '' : 'min-[1700px]:grid-cols-3'}`}>
      <div className={`min-w-0 ${few ? '' : 'min-[1700px]:col-span-2'}`}><DisksCard /></div>
      <DiskTempChart />
    </div>
  )
}
