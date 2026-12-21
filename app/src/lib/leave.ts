import { signOut } from 'next-auth/react'

/** Signs out and stays at the address in the browser: NextAuth's own redirect goes to NEXTAUTH_URL, which is another
 *  name of the hub when it is opened at the one of an uploaded certificate. */
export async function leave(): Promise<void> {
  await signOut({ redirect: false })
  window.location.replace('/login')
}
