// Minimal types for the parts of net-snmp CMD uses (lib/switchControl.ts).
declare module 'net-snmp' {
  export const Version2c: number
  export const ObjectType: { Integer: number; OctetString: number }
  export interface Varbind { oid: string; type?: number; value: unknown }
  export interface Session {
    get(oids: string[], cb: (err: Error | null, varbinds: Varbind[]) => void): void
    set(varbinds: Varbind[], cb: (err: Error | null, varbinds: Varbind[]) => void): void
    subtree(oid: string, maxRepetitions: number, feed: (varbinds: Varbind[]) => void, done: (err?: Error) => void): void
    close(): void
  }
  export function createSession(target: string, community: string, options?: { version?: number; timeout?: number; retries?: number }): Session
  export function isVarbindError(v: Varbind): boolean
  export function varbindError(v: Varbind): string
}
