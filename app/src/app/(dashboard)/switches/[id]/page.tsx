import { notFound, redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { accessOf, canSeeSite } from '@/lib/access'
import { switchPage, switchSource } from '@/lib/switchPage'
import SwitchView from './SwitchView'

// /switches/<source id> — the small dashboard of a switch a site's collector reads.
export const dynamic = 'force-dynamic'

export default async function SwitchPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/login')
  const src = await switchSource((await params).id)
  if (!src || !canSeeSite(await accessOf(session.user.id), src.siteId)) notFound()
  return <SwitchView initial={await switchPage(src)} />
}
