import GuestDetailView from './GuestDetailView'

// /infrastructure/{vmid} — the CT/VM page. All content is the client-side GuestDetailView
// (data from /api/infrastructure/guest/{vmid}, auto-refresh).
export const dynamic = 'force-dynamic'

export default function GuestPage({ params }: { params: { vmid: string } }) {
  return <GuestDetailView vmid={parseInt(params.vmid, 10)} />
}
