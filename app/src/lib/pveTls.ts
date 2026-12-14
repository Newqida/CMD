// TLS to the Proxmox API. Proxmox signs its node certificates with its own cluster CA, which no public
// CA list contains. Give CMD that CA (/etc/pve/pve-root-ca.pem from the Proxmox host, path in
// PROXMOX_CA_FILE) and the connection is verified normally, host name included — a certificate from
// anyone in the middle is refused. Without the file the connection is not verified (as before)
// and the app logs a warning at start.
import https from 'node:https'
import { readFileSync } from 'node:fs'
import { logger } from '@/lib/logger'

function loadCa(): Buffer | null {
  const file = process.env.PROXMOX_CA_FILE
  if (!file) {
    // A site that reads no Proxmox has no Proxmox connection to leave unverified. On CMD_SOURCE=none,
    // with no address configured, this warning named a source the site does not have — on every tick of
    // the collector, which is how a real warning turns into noise nobody reads any more.
    if (process.env.CMD_SOURCE === 'proxmox' || process.env.PROXMOX_HOST) {
      logger.warn('PROXMOX_CA_FILE not set — Proxmox TLS is not verified (see INSTALL.md, "Proxmox certificate")')
    }
    return null
  }
  try {
    return readFileSync(file)
  } catch (e) {
    logger.warn({ file, err: (e as Error).message }, 'PROXMOX_CA_FILE unreadable — Proxmox TLS is not verified')
    return null
  }
}

const CA = loadCa()

export function pveAgent(): https.Agent {
  return CA ? new https.Agent({ ca: CA }) : new https.Agent({ rejectUnauthorized: false })
}
