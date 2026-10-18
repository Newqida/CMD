import GuestDetailView from './GuestDetailView'

// /infrastructure/{vmid} — the CT/VM page. All content is the client-side GuestDetailView
// (data from /api/infrastructure/guest/{vmid}, auto-refresh).
export const dynamic = 'force-dynamic'

export default async function GuestPage(props: { params: Promise<{ vmid: string }> }) {
  const params = await props.params
  return <GuestDetailView vmid={parseInt(params.vmid, 10)} />
}
