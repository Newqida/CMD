import type { NextAuthOptions } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import { NextResponse } from 'next/server'
import { getServerSession, type Session } from 'next-auth'
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { clientIp, lockedFor, loginFailed, loginSucceeded } from '@/lib/loginGuard'
import { isDemoMode } from '@/lib/appSettings'

// ----------------------------------------------------------------------------
// Password hashing — Node crypto.scrypt (memory-hard, no third-party dependencies).
// Format: "scrypt:<salt-hex>:<hash-hex>"
// ----------------------------------------------------------------------------

const SCRYPT_KEYLEN = 64
const SCRYPT_COST = 16384 // 2^14 — the default recommendation

export function hashPassword(plain: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(plain, salt, SCRYPT_KEYLEN, { N: SCRYPT_COST })
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split(':')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const salt = Buffer.from(parts[1], 'hex')
  const expected = Buffer.from(parts[2], 'hex')
  const derived = scryptSync(plain, salt, expected.length, { N: SCRYPT_COST })
  return derived.length === expected.length && timingSafeEqual(derived, expected)
}

// ----------------------------------------------------------------------------
// Role hierarchy — viewer < editor < admin
// ----------------------------------------------------------------------------

export type Role = 'viewer' | 'editor' | 'admin'
export type Locale = 'en' | 'ru' | 'pl'

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 }

export function hasRole(userRole: Role, required: Role): boolean {
  return RANK[userRole] >= RANK[required]
}

// ----------------------------------------------------------------------------
// Current account state. The JWT only says who signed in; the role and whether the account still exists
// come from the database on every check (cached a few seconds), so deleting a user, changing the role
// or the password takes effect at once instead of when the 30-day cookie expires.
// ----------------------------------------------------------------------------

const ACCOUNT_TTL_MS = 5_000
const accounts = new Map<string, { at: number; row: { role: Role; pw: string } | null }>()

function passwordStamp(hash: string): string {
  return createHash('sha256').update(hash).digest('hex').slice(0, 16)
}

async function currentAccount(id: string): Promise<{ role: Role; pw: string } | null> {
  const hit = accounts.get(id)
  if (hit && Date.now() - hit.at < ACCOUNT_TTL_MS) return hit.row
  const u = await prisma.user.findUnique({ where: { id }, select: { role: true, passwordHash: true } })
  const row = u ? { role: u.role as Role, pw: passwordStamp(u.passwordHash) } : null
  accounts.set(id, { at: Date.now(), row })
  return row
}

/** Drop the cached state after a change to the account (role, password, delete). */
export function forgetAccount(id: string): void {
  accounts.delete(id)
}

// ----------------------------------------------------------------------------
// Bootstrap: if the users table is empty, create the first admin from
// ADMIN_USERNAME + ADMIN_PASSWORD env. Works once, on the first successful
// login after the migration.
// ----------------------------------------------------------------------------

async function bootstrapAdminIfEmpty(username: string, password: string): Promise<void> {
  const count = await prisma.user.count()
  if (count > 0) return
  if (username !== process.env.ADMIN_USERNAME) return
  if (password !== process.env.ADMIN_PASSWORD) return

  await prisma.user.create({
    data: {
      username,
      passwordHash: hashPassword(password),
      role: 'admin',
      name: username,
    },
  })
}

// ----------------------------------------------------------------------------
// NextAuth config
// ----------------------------------------------------------------------------

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        username: { label: 'Username', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        if (!credentials?.username || !credentials?.password) return null
        const { username, password } = credentials
        // brute force: an address with five failures (or a name with fifteen) waits 15 minutes (lib/loginGuard.ts)
        const ip = clientIp(req?.headers)
        const wait = lockedFor(ip, username)
        if (wait > 0) throw new Error(`locked:${Math.ceil(wait / 60)}`)

        // Bootstrap the first admin from env before the lookup
        await bootstrapAdminIfEmpty(username, password)

        const user = await prisma.user.findUnique({ where: { username } })
        if (!user || !verifyPassword(password, user.passwordHash)) {
          await loginFailed(ip, username)
          return null
        }
        loginSucceeded(ip, username)

        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        })

        return {
          id: user.id,
          name: user.name ?? user.username,
          email: user.email ?? undefined,
          role: user.role,
          locale: user.locale,
          pw: passwordStamp(user.passwordHash),
        }
      },
    }),
  ],
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  secret: process.env.NEXTAUTH_SECRET,
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.role = (user as { role: Role }).role
        token.locale = (user as { locale: Locale }).locale
        token.userId = user.id
        token.pw = user.pw
        return token
      }
      // a token from before this check (no pw) or of a deleted / re-passworded account no longer counts
      const acc = token.userId ? await currentAccount(token.userId) : null
      if (!acc || !token.pw || acc.pw !== token.pw) return { ...token, revoked: true }
      token.role = acc.role
      return token
    },
    async session({ session, token }) {
      if (token.revoked) return { expires: session.expires } as Session
      if (session.user) {
        // @ts-expect-error — session.user types are extended through declare module in next-auth.d.ts
        session.user.role = token.role
        // @ts-expect-error
        session.user.locale = token.locale
        // @ts-expect-error
        session.user.id = token.userId
      }
      return session
    },
  },
}

// ----------------------------------------------------------------------------
// Guards — for use in API routes
// ----------------------------------------------------------------------------

type RequireRoleResult =
  | { session: Session; error: undefined }
  | { session: Session | null; error: NextResponse }

export async function requireRole(minRole: Role): Promise<RequireRoleResult> {
  const session = await getServerSession(authOptions)
  if (!session?.user) {
    return {
      session: null,
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    }
  }
  const userRole = session.user.role
  if (!userRole || !hasRole(userRole, minRole)) {
    return {
      session,
      error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    }
  }
  return { session, error: undefined }
}

/** read-only routes: a live (not revoked) session of any role, or nobody at all while demo mode is on.
 *  The proxy checks the cookie but cannot see the database, so a deleted or demoted account is stopped here. */
export async function requireReader(): Promise<NextResponse | undefined> {
  const session = await getServerSession(authOptions)
  if (session?.user?.role) return undefined
  if (await isDemoMode().catch(() => false)) return undefined
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
