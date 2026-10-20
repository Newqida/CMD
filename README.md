# Command Center (CMD)

A dashboard for a Proxmox server: containers and VMs and their power, hardware state drawn "as in the rack", network and flows, monitoring, backups and a web terminal.
CMD does not measure anything by itself — it reads the **Proxmox API** and **Prometheus** and puts everything on one page.

- **Dashboard** — node summary (per-thread CPU load, network), containers and VMs, server sensors, ZFS, disks, gateway, site availability; one shared chart range from 30 seconds to a week, everything refreshes at least every 30 seconds.
- **Hardware diagram** — server, disk shelf and switch drawn from device templates: bays, ports, power supplies, fans, RAID state and rebuild progress. An unplugged cable or a missing module stays on the diagram in red with the time it was lost; devices behind switch ports are identified automatically (Proxmox containers and VMs, DNS names, vendor by MAC).
- **Containers and VMs** — load, history, who talks to whom, start and stop.
- **Network** — flows "who → whom → which port", bans, DNS, VPN (live ZeroTier members from the Central API); the request path to every public site (domains are found automatically from Cloudflare and the nginx log).
- **Inventory** — the equipment registry: locations, racks, devices with serials, interfaces, disks by bay, cables; a journal with rollback, CSV and NetBox import, a rack view by U. Disks, NICs and cables CMD sees itself are filled in automatically or offered for review.
- **Events and knowledge** — alerts and logs, wiki and documentation, backup calendar.
- **Terminal** — SSH in the browser; machines are added from the UI (each may have its own key), every session is logged, host keys are checked.
- **Site** — what CMD found on this installation, what is missing and how to add it, plus an editor for the site description and custom tiles (a Dashboard tile from a PromQL query, no code needed).
- **Security** — viewer / editor / admin roles checked against the database on every request, brute-force login protection, cross-origin requests refused, security headers, admin scripts run in a separate container without the app's secrets, verified TLS to Proxmox.
- UI in English, Russian and Polish; seven layouts and seven colour palettes, light and dark theme.

## Quick start

You need Docker with `docker compose` v2, `python3`, `openssl` and a Proxmox API token with the `PVEAuditor` role.

```bash
git clone https://github.com/<owner>/<repository>.git command-center
cd command-center
./install.sh
```

The wizard asks for the Proxmox address and token and the Prometheus address (optional), detects the server, shelf, switches and available modules,
writes the configuration and starts the containers. Details — [INSTALL.md](INSTALL.md); naming and configuration rules — [CONVENTIONS.md](CONVENTIONS.md).

Three levels — useful from the first minute, the rest is added following the hints on the **Site** page:

| Level | What you need | What works |
|---|---|---|
| 0 | a Proxmox token only | containers and VMs, power, backups |
| 1 | + Prometheus with node_exporter | charts, Dashboard, alerts |
| 2 | + collectors from `deploy/` | hardware diagram, flows, switch, shelf |

## Project layout

| Folder | Contents |
|---|---|
| `app/` | the application (Next.js 16, React 19, TypeScript, Tailwind, Prisma + PostgreSQL; Node 24) |
| `app/src/devices/templates/` | device templates: what a server, shelf or switch model looks like |
| `app/src/modules/` | modules: one folder each — description (`module.json`) and collectors (`collect.ts`) |
| `terminal/` | web terminal (WebSocket → SSH) |
| `runner/` | `cc-runner`: runs admin scripts and Ansible playbooks with a clean environment |
| `deploy/` | metric collectors for the server and the gateway, host scripts (`cc-host-cmd`, `cc-firewall-cmd`, `cmd-backup`, `cmd-sync`), example settings |
| `scripts/` | `discover.py` (auto-discovery), `check-site.py` (site check), `audit.sh` (containers and VMs from Proxmox) |
| `install.sh` | installation wizard |

Everything specific to your site lives in three files that never go into git: `.env` (secrets), `site.json` (site description)
and `inventory.json` (containers and VMs from Proxmox).

## Containers

| Container | Role |
|---|---|
| `cc-app` | web UI, API, collectors, equipment registry, database backup |
| `cc-runner` | admin scripts and Ansible; its environment holds only `RUNNER_TOKEN` |
| `cc-terminal` | web terminal; asks `cc-app` for the user's role, checks the WebSocket origin |
| `cc-docker-proxy` | read-only Docker API for the log viewer (no exec, start/stop or images) |
| `cc-nginx` | reverse proxy, HSTS over HTTPS, login rate limit, real client address behind Cloudflare |
| `cc-postgres` | PostgreSQL 16 |

No container keeps extra kernel capabilities (`cap_drop: ALL`, `no-new-privileges`).

## Development

```bash
cd app && npm ci && npx prisma generate
npm run typecheck && npm run lint
npm test                                   # unit tests (Vitest): route guards, proxy (src/proxy.ts), sessions, registry, site schema, collectors
npm run deadcode                           # knip: unused files, exports, dependencies
python3 scripts/check-i18n.py --strict     # every UI string exists in all three languages
```

Database schema: edit `prisma/schema.prisma`, then `npm run db:migrate -- --name what_changed` against a development
database creates a migration in `prisma/migrations/`. The app applies pending migrations at start (`scripts/db-migrate.sh`).

Rules: no addresses, names or IDs of a particular site in the code — only in `site.json`; every UI text is a key in `app/messages/{en,ru,pl}.json`;
new API routes check the role themselves (`requireRole`).

CI (`.github/workflows/ci.yml`) runs the same checks. On a `vX.Y.Z` tag (`release.yml`) Docker images are published to GitHub Container Registry.

## Adding a module

Each module is a folder `app/src/modules/<id>/` with `module.json` (description) and `collect.ts` (collectors);
the steps are listed at the top of `app/src/modules/index.ts` and in `docs/MODULES.md`. If you only need one number from Prometheus,
you do not need a module: **Site → Editor → Custom tiles**.

## Adding a device

Copy the closest file in `app/src/devices/templates/`, adjust the numbers (bays, ports, slots), add the import to `app/src/lib/devices.ts`
and a `match` field — a regular expression for the model name, so auto-discovery picks the template by itself.

## Versions

`x.y.z` is a release, `x.y.z-beta.N` is a preview. 1.0.0 is the first release — see [CHANGELOG.md](CHANGELOG.md). A clean install on other hardware is still to be tried; reports are welcome.

## License

MIT — see [LICENSE](LICENSE).
