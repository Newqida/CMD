// Type augmentation for the next-auth Session + JWT
// Extends session.user with role/locale/id.
import type { DefaultSession } from 'next-auth'

type Role = 'viewer' | 'editor' | 'admin'
type Locale = 'en' | 'ru' | 'pl'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      role: Role
      locale: Locale
    } & DefaultSession['user']
  }

  interface User {
    role?: Role
    locale?: Locale
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    userId?: string
    role?: Role
    locale?: Locale
  }
}
