import RoleGate from '@/components/RoleGate'

// only admin and above can use this form (the API requires the same)
export default function Layout({ children }: { children: React.ReactNode }) {
  return <RoleGate min="admin" back="/scripts">{children}</RoleGate>
}
