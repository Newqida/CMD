# Command Center (CMD)

One place to see your machines: servers and the devices around them, hardware state drawn "as in the rack",
containers and VMs and their power, network and flows, monitoring, backups and a web terminal.

CMD measures nothing by itself and runs on any machine with Docker — Linux, Windows or macOS, a mini-PC is
plenty. Servers attach to it themselves: a one-time invitation, and from then on each server reports what it
is and pushes its metrics with its own token (**Settings → Agents**). A virtualisation platform is a *source*
CMD can read on top of that, not a requirement: Proxmox today, others through the same agent.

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

## Installation

### 1. What you need

Only the first table is required. Everything else is a source you add when you have it.

| On the machine that will run CMD | Why |
|---|---|
| Docker with `docker compose` v2, `python3`, `openssl` | CMD runs as seven containers; nothing is installed on the host itself |
| 2 GB RAM, 10 GB disk | the app, PostgreSQL and the metric store |

| Sources you may add | What it gives | Required |
|---|---|---|
| Your servers themselves, through the agent | what each server is (chassis, serial, disks, SMART) and its metrics | no, but this is the point |
| Proxmox VE and an API token with the `PVEAuditor` role | containers and VMs, node state, PVE backups | only for a Proxmox site |
| A second Proxmox token with `VM.PowerMgmt` | the start / stop buttons | no |
| Prometheus with `node_exporter` | the charts and the Dashboard as they are drawn today | no |
| Loki, Alertmanager, Grafana | gateway logs, alerts, "details" links | no |
| Collectors from `deploy/` | disk shelf, switch over SNMP, flows on the gateway | no |

Other platforms (libvirt/KVM, Docker, Hyper-V, vSphere) arrive through the same agent — see
[agent/README.md](agent/README.md). Nothing in CMD assumes Proxmox: a site without it installs, starts and
is useful; the blocks that have no source stay hidden and the **Site** page says what is missing.

### 2. Install

One command on a machine that has nothing — it works out what the machine is, installs what is missing
and fetches the latest release:

```bash
curl -fsSL https://raw.githubusercontent.com/Newqida/CMD/main/scripts/bootstrap.sh | bash
```

Or from a clone, which is the same installer:

```bash
git clone https://github.com/<owner>/<repository>.git command-center
cd command-center
sudo ./install.sh
```

Without Docker — the same CMD as systemd services: `sudo ./install.sh --native`.
On a Proxmox node CMD goes into a container of its own: `bash scripts/proxmox/create-ct.sh`.
On Windows, in an elevated PowerShell: `.\install.ps1` (WSL2, no Docker Desktop needed).
In a virtual machine, from the hypervisor: `deploy/cloud-init/cmd.yaml` as its user data.
On a machine with Docker and nothing else: the installer is a container too (`deploy/installer/`).
Each road is a section of [INSTALL.md](INSTALL.md), and a page of its own in
[docs/install/](docs/install/) — one walk-through per system, for the hub and for the agent,
from an empty machine to a server that reports.

The first question is what CMD should read on this site: `proxmox`, or **`none`** — a complete installation
where the servers report themselves through the agent. Then the admin login, the port, and `.env` with
generated secrets (mode 600). If you answered `proxmox`, it asks for the address and tokens. Then the
Prometheus address (optional) and auto-discovery: from whatever sources exist it works out the server and its
template by model, the network ports, the disk shelf, the switches and which modules to enable, and drafts
`site.json`. Finally it builds and starts the containers.

```bash
./install.sh --no-start     # prepare the files, start nothing
./install.sh --check        # check an existing installation: configs, templates, Proxmox, Prometheus, modules
./install.sh --native       # no Docker: the same CMD as systemd services (INSTALL.md)
```

Running it again is safe: `.env`, `site.json` and the SSH keys are never overwritten.

### 3. First sign-in

CMD is opened at `https://<host>:48443`; the browser warns once, until you add the hub's trust file (Settings → System → HTTPS). Sign in with the admin login from the wizard, then **delete
`ADMIN_PASSWORD` from `.env`** — it only exists to create the first user. Expose CMD to the outside only
through your own HTTPS reverse proxy.

Four levels — useful from the first minute, the rest is added following the hints on the **Site** page:

| Level | What you add | What works |
|---|---|---|
| 0 | nothing but CMD | the equipment registry, documentation and wiki, the web terminal, database backups, users and roles |
| 1 | + your servers, through the agent | what each server is — chassis, serial, network cards, disks, SMART — kept current by itself, and its metrics in CMD's own store |
| 2 | + a platform to read (Proxmox now) | containers and VMs, their power, node state, PVE backups |
| 3 | + Prometheus and the collectors from `deploy/` | the charts and the Dashboard, the hardware diagram, flows, switch, shelf |

The metrics the agents push go to CMD's own VictoriaMetrics. Without a Prometheus of your own, the installer
points the UI at that store (`http://victoria:8428` in `site.json`), and the charts read what the agents sent;
with one, the UI reads your Prometheus, and the collectors from `deploy/` feed it.

### 4. Adding servers: the agent

A server outside Proxmox — a bare-metal box, a VM somewhere else, another site — reports itself with
`cmd-agent`: one static binary that sends what the server is (chassis, serial, network cards, disks, SMART)
and nothing else. It has no code that receives a command.

In CMD, **Settings → Agents** (admin) creates an invitation and shows the ready command once. On the server:

```bash
cd agent
./build.sh                 # once: dist/cmd-agent-<version>-linux-amd64
./fetch-vmagent.sh         # once, if you want metrics from this server as well
sudo ./install.sh --hub https://cmd.example.com --token cmd-enrol-…
```

That enrols the server (its own token, revocable on its own), sends the first snapshot, enables an hourly
timer — and sets up `vmagent`, which scrapes the server's local exporters and pushes them to CMD's own
VictoriaMetrics. Nothing has to be opened on the server: the agent and vmagent both dial outwards, and the hub
stamps every metric with the identity behind the token, so one server cannot report as another. Revoking the
server in **Settings → Agents** stops its snapshots and its metrics at once.
See [agent/README.md](agent/README.md).

### 5. Updating

```bash
git pull                  # in the clone, not in /opt/command-center
./install.sh --update     # settings, keys and data stay
```

Details — [INSTALL.md](INSTALL.md) and [docs/install/](docs/install/). The rest of the project documentation — the plan, the protocol
notes, the design files and the change history — is kept outside this repository, with the maintainer.

## Project layout

| Folder | Contents |
|---|---|
| `app/` | the application (Next.js 16, React 19, TypeScript, Tailwind, Prisma + PostgreSQL; Node 24) |
| `app/src/devices/templates/` | device templates: what a server, shelf or switch model looks like |
| `app/src/modules/` | modules: one folder each — description (`module.json`) and collectors (`collect.ts`) |
| `agent/` | `cmd-agent`: one static Go binary a server runs to report itself (inventory, report-only, its own token) |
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
| `cc-docker-proxy` | the log streams of the listed containers for the log viewer — nothing else of the Docker API (no inspect, exec, start/stop or images) |
| `cc-nginx` | reverse proxy, HSTS over HTTPS, login rate limit, real client address behind Cloudflare |
| `cc-postgres` | PostgreSQL 16 |
| `cc-victoria` | VictoriaMetrics: the metrics agents push (one node, 13 months); no published port |

Every container drops all kernel capabilities (`cap_drop: ALL`, `no-new-privileges`) and adds back only what
it needs: `cc-postgres` and `cc-nginx` to start as root and drop to their own user, `cc-docker-proxy` the same
for its worker, `cc-vpn` `NET_ADMIN` for the WireGuard interface.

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

`scripts/preflight.sh` runs everything CI runs, locally, on the committed tree — about two minutes, and a
green result means CI will be green too. `scripts/install-hooks.sh` makes it run before every push.

CI (`.github/workflows/ci.yml`) runs the same checks on `main` and `dev`. On a `vX.Y.Z` tag (`release.yml`)
Docker images are published to GitHub Container Registry. Branches, checks and the rules a change has to
keep: [CONTRIBUTING.md](CONTRIBUTING.md).

## Adding a module

Each module is a folder `app/src/modules/<id>/` with `module.json` (description) and `collect.ts` (collectors);
the steps are listed at the top of `app/src/modules/index.ts`: the folder, its import line in `modules/defs.ts` (and in
`modules/index.ts` when it has `collect.ts`), its id in `MODULES` (`lib/modules.ts` — `test/modules.test.ts` checks
they match), and the translation `site.mod.gives.<id>`. If you only need one number from Prometheus,
you do not need a module: **Site → Editor → Custom tiles**.

## Adding a device

Copy the closest file in `app/src/devices/templates/`, adjust the numbers (bays, ports, slots), add the import to `app/src/lib/devices.ts`
and a `match` field — a regular expression for the model name, so auto-discovery picks the template by itself.

## Versions

`x.y.z` is a release, `x.y.z-beta.N` is a preview. 1.0.0 is the first release. A clean install on other hardware is still to be tried; reports are welcome.

## License

MIT — see [LICENSE](LICENSE).
