import Sidebar from '@/components/layout/Sidebar'
import LastPage from '@/components/layout/LastPage'
import TopNav from '@/components/layout/TopNav'
import QuickRail from '@/components/layout/QuickRail'
import DemoModeBanner from '@/components/DemoModeBanner'
import AutoRefresh from '@/components/AutoRefresh'
import { Suspense } from 'react'
import { navSeed } from '@/lib/navSeed'

// Sidebar and TopNav are both in the DOM; visibility is controlled by CSS via the `data-preset`
// attribute on <html>:
//   main     → sidebar, TopNav hidden (default)
//   graphite → TopNav (pill menu), sidebar hidden
//   japan    → a narrow icon rail that opens on hover, TopNav hidden
// (below 1024 px every theme shows the TopNav)
// Selectors are in globals.css. This switches the preset without a reload and without
// a hydration mismatch (both structures are already rendered by the server).
export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // the menu is drawn from what the site already is, not from "everything until the API answers"
  const seed = navSeed()
  return (
    <div className="flex min-h-screen flex-col">
      <DemoModeBanner />
      <AutoRefresh />
      <Suspense fallback={null}><LastPage /></Suspense>
      <TopNav {...seed} />
      <div className="flex flex-1">
        <Sidebar {...seed} />
        <QuickRail />
        <div className="main-content flex-1 flex flex-col min-w-0">
          <main className="flex-1 p-3 sm:p-6 min-w-0">
            {children}
          </main>
        </div>
      </div>
    </div>
  )
}