// Server guard for a page that only some roles can use (a form to create or edit): anyone else is sent
// back to the list instead of seeing a form that ends in "Forbidden". The API checks the same role.
import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

const RANK = { viewer: 0, editor: 1, admin: 2 } as const
type Role = keyof typeof RANK

export async function allowed(min: Role): Promise<boolean> {
  const role = ((await getServerSession(authOptions))?.user?.role ?? 'viewer') as Role
  return (RANK[role] ?? 0) >= RANK[min]
}

export default async function RoleGate({ min, back, children }: { min: Role; back: string; children: React.ReactNode }) {
  if (!(await allowed(min))) redirect(back)
  return <>{children}</>
}
