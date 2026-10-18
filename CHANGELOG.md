# Changelog

## 1.0.0 — 2026-10-19

First release.

**Equipment registry (Inventory).** Locations (nested), racks, devices with serial and asset tag, interfaces (MAC, IP),
components (disks by bay, PSUs, cards) and cables. Journal of every change with rollback, CSV export and import,
read-only import from NetBox, first fill from `site.json`. Discovery of disks (enclosure bays, Proxmox), interfaces
(host snapshots) and cables (switch FDB), applied automatically or offered for review. Rack view by U. Once it has
monitored devices, the registry draws the rack diagram and labels switch ports.

**Security.** Sessions re-checked against the database (deleted or demoted users lose access at once, a password
change ends other sessions); cross-origin requests and WebSocket handshakes refused; security headers (CSP, HSTS over
HTTPS, frame and content-type protection); admin scripts and Ansible run in `cc-runner` without the app's secrets;
the terminal reads container logs through a read-only docker-socket-proxy; SSH host keys remembered and checked;
Proxmox TLS verified with the cluster CA; all containers without extra kernel capabilities.

**Platform.** Next.js 16, React 19, Node 24; modules as folders; ZeroTier members from the Central API; a key per
terminal machine; host snapshot module `deploy/host/cmd-sync/`.

See `INSTALL.md` for setup.
