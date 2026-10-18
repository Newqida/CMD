import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import DeviceView from './DeviceView'

export const dynamic = 'force-dynamic'

// /inventory/<id> — one device of the registry as a document: passport, place, interfaces and cables, components.
export default async function DevicePage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const role = (await getServerSession(authOptions))?.user?.role ?? 'viewer'
  return <DeviceView id={Number(id)} role={role} />
}
