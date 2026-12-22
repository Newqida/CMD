import { notFound, redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions, hasRole } from '@/lib/auth'
import { accessOf, canControlSite, canSeeSite } from '@/lib/access'
import { switchPage, switchSource } from '@/lib/switchPage'
import { moduleOn } from '@/lib/inventory'
import SwitchView from './SwitchView'

// /switches/<source id> — the small dashboard of a switch a site's collector reads.
export const dynamic = 'force-dynamic'

export default async function SwitchPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/login')
  const src = await switchSource((await params).id)
  const access = await accessOf(session.user.id)
  if (!src || !canSeeSite(access, src.siteId)) notFound()
  const mayControl = Boolean(session.user.role && hasRole(session.user.role, 'admin')) && canControlSite(access, src.siteId)
  return <SwitchView initial={await switchPage(src, mayControl)} console={mayControl && moduleOn('terminal')} />
}
