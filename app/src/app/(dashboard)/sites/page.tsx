import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { accessOf, canSeeSite } from '@/lib/access'
import { listSites } from '@/lib/sites'

// /sites — the page of the site this CMD was installed for, or of the first one this person may see.
export const dynamic = 'force-dynamic'

export default async function SitesPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/login')
  const access = await accessOf(session.user.id)
  const mine = (await listSites()).filter((s) => canSeeSite(access, s.id))
  const site = mine.find((s) => s.isDefault) ?? mine[0]
  redirect(site ? `/sites/${site.id}` : '/')
}
