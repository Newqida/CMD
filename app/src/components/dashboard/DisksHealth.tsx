'use client'

// The disks on the left, as wide as their table is, so nothing of it has to be scrolled to; the temperatures of the same
// disks take what is left beside it, and go under it where that would be too little.

import DisksCard from './DisksCard'
import DiskTempChart from './DiskTempChart'

export default function DisksHealth() {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-4 @5xl:grid-cols-[minmax(0,max-content)_minmax(18rem,1fr)]">
        <div className="min-w-0"><DisksCard /></div>
        <div className="min-w-0"><DiskTempChart /></div>
      </div>
    </div>
  )
}
