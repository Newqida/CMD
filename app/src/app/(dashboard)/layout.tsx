import Sidebar from '@/components/layout/Sidebar'
import TopNav from '@/components/layout/TopNav'
import DemoModeBanner from '@/components/DemoModeBanner'
import AutoRefresh from '@/components/AutoRefresh'

// Sidebar + TopNav оба в DOM, видимость управляется CSS через `data-preset`
// атрибут на <html>:
//   data-preset="main"  → sidebar видим, TopNav скрыт (default)
//   data-preset="japan" → sidebar скрыт, TopNav видим, оформление «бумага и тушь»
// Селекторы в globals.css. Это позволяет менять preset без reload и без
// hydration mismatch (обе структуры уже отрендерены сервером).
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