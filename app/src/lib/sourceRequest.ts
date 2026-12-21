// What the two routes of a site's sources share.
import type { NextRequest } from 'next/server'

/** The person's browser reached the hub over HTTPS: nginx says so, and overwrites whatever a client claims. */
export const overHttps = (req: NextRequest): boolean => req.headers.get('x-forwarded-proto') === 'https'

export const SAVE_STATUS = { 'no-collector': 409, 'collector-old': 409, taken: 409, 'not-found': 404, host: 400 } as const
