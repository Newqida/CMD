'use client'
// The signed-in user's role on the client, to hide what they cannot do (the API checks the same rules).
// Until the session is loaded everything counts as not allowed, so buttons never flash in and out.
import { useSession } from 'next-auth/react'

export type Role = 'viewer' | 'editor' | 'admin'

export function useRole(): { role: Role | null; canEdit: boolean; isAdmin: boolean } {
  const role = (useSession().data?.user as { role?: Role } | undefined)?.role ?? null
  return { role, canEdit: role === 'editor' || role === 'admin', isAdmin: role === 'admin' }
}
