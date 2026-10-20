'use client'

import { useState } from 'react'
import DomainSidebar from './DomainSidebar'
import DomainList from './DomainList'
import DomainMetrics from './DomainMetrics'
import VisitorGlobe from './VisitorGlobe'

// Domain tab — Liquid Glass Domain Registry.
// Layout:
// - Top: 5 Overview metrics (Unique visitors / Requests / Cached % / Data served / Data cached)
// - Middle: 2-col grid — left sidebar (Health/Total/Heatmap/Countries) + right registry list
// - Bottom: globe with visitor arcs to the server

export default function DomainTab() {
  const [totalRecords, setTotalRecords] = useState(0)

  return (
    <div className="space-y-6">
      {/* CF Overview-style metrics row */}
      <DomainMetrics />

      {/* Records + sidebar */}
      <div className="grid gap-6 md:grid-cols-[280px_1fr]">
        <aside className="order-2 md:order-1">
          <DomainSidebar totalRecords={totalRecords} />
        </aside>
        <div className="order-1 md:order-2 min-w-0">
          <DomainList onCountChange={setTotalRecords} />
        </div>
      </div>

      {/* Globe: where the visitors come from */}
      <VisitorGlobe />
    </div>
  )
}
