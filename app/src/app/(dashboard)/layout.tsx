import Sidebar from '@/components/layout/Sidebar'
import TopNav from '@/components/layout/TopNav'
import DemoModeBanner from '@/components/DemoModeBanner'
import AutoRefresh from '@/components/AutoRefresh'

// Sidebar and TopNav are both in the DOM; visibility is controlled by CSS via the `data-preset`
// attribute on <html>:
//   data-preset="main"  → sidebar visible, TopNav hidden (default)
//   data-preset="japan" → sidebar hidden, TopNav visible, "paper and ink" look
// Selectors are in globals.css. This switches the preset without a reload and without
// a hydration mismatch (both structures are already rendered by the server).
export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <DemoModeBanner />
      <AutoRefresh />
      <TopNav />
      <div className="flex flex-1">
        <Sidebar />
        <div className="flex-1 flex flex-col min-w-0">
          <main className="flex-1 p-3 sm:p-6 min-w-0">
            {children}
          </main>
        </div>
      </div>
    </div>
  )
}