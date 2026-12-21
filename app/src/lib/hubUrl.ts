// Where this hub is. Two addresses, because two kinds of callers need different things of them.
//
// People open NEXTAUTH_URL — with the hub's own HTTPS that is https://<hub>:48443, whose certificate a browser
// learns to trust once. A server that is about to join has not learned anything yet: `curl https://…/install`
// would refuse that certificate, so it is given CMD_HTTP_URL, the plain port, which keeps answering agents.

const trimmed = (raw: string | undefined): string => (raw ?? '').trim().replace(/\/+$/, '')

/** The address a new server dials: the plain port when the site itself moved to the hub's own HTTPS. */
export const agentHubUrl = (): string => trimmed(process.env.CMD_HTTP_URL) || trimmed(process.env.NEXTAUTH_URL)

export const httpsPort = (): string => (process.env.CMD_HTTPS_PORT ?? '').trim() || '48443'

/** The site is opened at the hub's own HTTPS port — not at a reverse proxy's, and not over plain http. */
export function ownHttps(): boolean {
  try {
    const u = new URL(trimmed(process.env.NEXTAUTH_URL))
    return u.protocol === 'https:' && (u.port || '443') === httpsPort()
  } catch {
    return false
  }
}

/** Host of the address people open, lower case, without a port. */
export function siteHost(): string {
  try {
    return new URL(trimmed(process.env.NEXTAUTH_URL)).hostname.toLowerCase()
  } catch {
    return ''
  }
}
