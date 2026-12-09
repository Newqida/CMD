// Site modules: which parts of CMD this site uses. Client-safe — no file access here, so both the server
// (lib/inventory) and the browser (hooks/useInventory) decide the same way.
//
// Watching is what CMD does everywhere; acting on a machine is not. Everything that runs something,
// opens a shell or changes rules is off until a site turns it on, so a fresh install watches and nothing more.

export const MODULES = [
  'ipmi', 'smart', 'enclosure', 'switch', 'flows', 'gateway', 'security', 'probes', 'cloudflare', 'zerotier',
  'scripts', 'terminal', 'firewall',
] as const
export type ModuleName = (typeof MODULES)[number]

/** Modules a site has to ask for: they act on machines or show someone else's secrets. */
export const OFF_BY_DEFAULT: ReadonlySet<string> = new Set(['scripts', 'terminal', 'firewall', 'security'])

/** Is this module on, given what the site's config says about it. No entry — the default above decides. */
export function moduleEnabled(modules: Record<string, boolean> | undefined, name: string): boolean {
  const v = modules?.[name]
  if (v === undefined) return !OFF_BY_DEFAULT.has(name)
  return v !== false
}
