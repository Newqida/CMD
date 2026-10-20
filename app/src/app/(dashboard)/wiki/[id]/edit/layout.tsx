import RoleGate from '@/components/RoleGate'

// only editor and above can use this form (the API requires the same)
export default function Layout({ children }: { children: React.ReactNode }) {
  return <RoleGate min="editor" back="/wiki">{children}</RoleGate>
}
