'use client'

// The disks on the left, the temperatures of the same disks on the right, half of the page each.

import DisksCard from './DisksCard'
import DiskTempChart from './DiskTempChart'

export default function DisksHealth() {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <div className="min-w-0"><DisksCard /></div>
      <div className="min-w-0"><DiskTempChart /></div>
    </div>
  )
}
