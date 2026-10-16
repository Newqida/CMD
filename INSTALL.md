# Installing Command Center on a new site

CMD is a dashboard for a Proxmox server: hardware, containers and VMs, network and monitoring. CMD does not measure anything itself —
it reads the **Proxmox API** and **Prometheus** (and Loki, if present). The more collectors a site has, the more blocks the dashboard shows;
whatever is missing is switched off in `site.json` and its block is simply hidden.

## Prerequisites

| What | Why | Required |
|---|---|---|
| A machine or container with Docker and `docker compose` v2, `python3`, `openssl` | CMD runs here (4 containers) | yes |
| Proxmox VE and an API token with the `PVEAuditor` role | list of containers and VMs, node state | yes |
| Prometheus with the server's `node_exporter` and `pve-exporter` | almost every chart and card | yes |
| A second Proxmox token with `VM.PowerMgmt` | start / stop buttons for containers and VMs | no |
| Loki, Alertmanager, Grafana | gateway logs, alerts, "details" links | no |

## Installation

```bash
git clone https://github.com/<owner>/<repository>.git command-center && cd command-center
./install.sh
```

You do not install the application's dependencies by hand: they are installed inside the Docker image at build time (`npm ci`).
The host itself only needs Docker, `python3` and `openssl`.

What the wizard does:
1. checks the environment;
2. asks for the Proxmox address and tokens, the admin login and the port — writes `.env` (generates the secrets, file mode 600);
3. creates the data folders and three SSH keys;
4. asks for the Prometheus address (optional) and runs auto-discovery `scripts/discover.py`: from Proxmox and Prometheus it detects
   the server and its template by model, network ports, the shelf, switches and which modules to enable — and drafts `site.json`;
5. takes the topology from Proxmox into `inventory.json` (`scripts/audit.sh`);
6. checks the site (`scripts/check-site.py`);
7. builds and starts the containers.

Running it again is safe: existing `.env`, `site.json` and keys are not overwritten.
Prepare the files only: `./install.sh --no-start`. Check only: `./install.sh --check`.

## Site files

| File | Contents | Written by |
|---|---|---|
| `.env` | secrets and the Proxmox address | `install.sh`, then by hand |
| `site.json` | site description: modules, devices, gateway, sites, ports | by hand from `site.example.json`, or the web editor |
| `inventory.json` | containers, VMs and networks from Proxmox | `scripts/audit.sh` (re-run after adding containers or VMs) |
| `docker-compose.override.yml` | mounts these files and your own folders for the Docs section | `install.sh`, then by hand |

Changes to `site.json` and `inventory.json` are picked up within 30 seconds without a restart. After editing `.env` run `docker compose up -d`.

### site.json — the essentials

- **`modules`** — what exists on the site: `ipmi`, `smart`, `enclosure`, `switch`, `flows`, `gateway`, `security`, `probes`, `cloudflare`, `zerotier`.
  `false` — the collector is not polled and the block is hidden.
- **`rack`** — which devices to draw and with which template (`app/src/devices/templates/*.json`):
  `template`, `title`; for a server `cards` (cards in slots, `sasPorts` — external SAS) and `metrics`
  (`instance` — node_exporter label, `ipmiJob`, `enclosure`, `nics` — interfaces in rear-port order, `sysDisk`);
  for a shelf `metrics.enclosure` and `pool`.
- **`devices`** — router, access point, switch, server, BMC: `id`, `kind`, `name`, `ip`, `macs` (switch ports are labelled by MAC).
- **`gateway`** — the gateway (a container or VM): `vmid`, its addresses `ips`, `sshHost` for the Firewall tab, `zones` (interface → network).
- **`services`** — public sites and where they lead (Architecture page).
- **`portNames`** — your own port names for the flow table.
- **`grafana`** — Grafana `url` for "open in Grafana" links; if your dashboards have their own uids — `dashboards`: `{ "zfs": "my-uid", … }` (default `cmd-<section>`).
- **`customTiles`** — your own Dashboard tiles: `title`, PromQL `query`, `unit`, `warn` / `bad` thresholds.

All of this can also be edited in the UI: **Site → Editor** (admin only). Edits are stored in the database on top of `site.json`.

No template for your device? Copy the closest one to a new file, adjust the numbers and add the import to `app/src/lib/devices.ts`.

## Metric collectors (`deploy/`)

Installed on the target machine as root; they write a file for `node_exporter`
(which must run with `--collector.textfile.directory=/var/lib/node_exporter/textfile`).

| Module | Command | Where | Settings |
|---|---|---|---|
| `enclosure` | `deploy/install-exporter.sh hw-textfile` | the server with the disk shelf | `/etc/default/hw-textfile`: shelf model, labels, `HW_HBA_PORTS` |
| `switch` | `deploy/install-exporter.sh sw-textfile` | any Linux host that can reach the switch | `/etc/default/sw-textfile`: address, SNMP community, port count |
| `flows` | `deploy/install-exporter.sh flow-exporter` | the gateway (Linux router) | needs `conntrack` |

The other modules use ready-made exporters: `ipmi_exporter`, `smartctl_exporter`, `blackbox_exporter`, `nginx-prometheus-exporter`,
`fail2ban_exporter`. What CMD expects in Prometheus and under which names — `deploy/prometheus/scrape.example.yml`.

## SSH keys

`install.sh` creates three keys; distribute the public parts by hand — without them the matching feature simply does not work.

| Key | Where the `.pub` goes | What it enables | How to restrict |
|---|---|---|---|
| `terminal-keys` | `authorized_keys` of the machines you add on the Terminal page | the Terminal tab (admin only) | `from="CMD address"` |
| `host-shutdown-key` | root on the Proxmox server | host shutdown, fan speed | `command="/usr/local/bin/cc-host-cmd"` — script in `deploy/host/` |
| `firewall-key` | root on the gateway | the Firewall tab | `command="/usr/local/bin/cc-firewall-cmd"` — script in `deploy/host/` |

Both scripts read their settings from `/etc/default/<script name>` (`KEY=value`, see the header of each script) and refuse
what is not configured:

- `cc-host-cmd` — `FAN_DRIVER=dell` enables fan control (Dell PowerEdge iDRAC, through the local BMC; other vendors: add a
  driver function in the script), `SHUTDOWN_CMD=/path/to/your/script` enables "Shut down the host". Fan buttons appear on the
  Dashboard only when the server has "Fan control from CMD" ticked on the Site page.
- `cc-firewall-cmd` — `SCRIPTS="…"` lists your firewall files shown on the Firewall tab (default `/etc/iptables/rules.v4
  /etc/nftables.conf`), `BANLIST=` is the ban list file your boot-time firewall should load.

## Access

- By default CMD listens on `http://<host>:8080` (`CMD_PORT`). Expose it only through your own HTTPS reverse proxy.
- Login is protected against brute force: five failures from one address block that address for 15 minutes (`LOGIN_MAX_FAILS`, `LOGIN_LOCK_MINUTES` in `.env`).
- If Prometheus requires a password (basic auth), set `PROMETHEUS_USER` and `PROMETHEUS_PASSWORD` in `.env`.
- Without login only the login page, invitations and `/api/health` are reachable; Prometheus scrapes `/api/metrics` from the internal address.
- Roles: `admin` — power, terminal, scripts, site editor; `editor` — docs, wiki, alert silences, manual equipment; `viewer` — read-only.

## Auto-discovery and the Site page

```bash
scripts/discover.py --prometheus http://HOST:9090 --report   # what was found and what is missing
scripts/discover.py --prometheus http://HOST:9090            # draft site.json to stdout
```

The server template is chosen by the model from `node_dmi_info` (the template's `match` field); without an exact match a generic one is used.
A shelf is recognised by its bay count, a switch by its port count.
What cannot be learned from metrics (gateway, public sites, device names and MACs, cards in slots) is left empty.

Inside CMD the **Site** page shows the same: the installation level, connections, for every module what it gives, whether it works and which command adds it,
which devices on the diagram got data, and the list of fields still to fill in.

## Prebuilt images instead of building

If your repository builds images to GitHub Container Registry (`.github/workflows/release.yml`, triggered by a `vX.Y.Z` tag):

```bash
echo 'CMD_IMAGE_PREFIX=ghcr.io/<owner>/<repository>' >> .env
docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.ghcr.yml pull
docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.ghcr.yml up -d
```

For a private repository run `docker login ghcr.io` first with a token that has `read:packages`.

## Checking and updating

```bash
./install.sh --check                # configs, templates, Proxmox, Prometheus, metrics of every module
git pull && docker compose up -d --build
```

## Several devices of the same kind

`rack` may list several servers, shelves and switches — each entry with its own unique `device`.

| What | How they differ in metrics | What to set in `rack` |
|---|---|---|
| Servers | node_exporter `instance` label; BMC — `ipmiJob` and, if the job is shared, `ipmiInstance` | `metrics.instance`, `metrics.ipmiJob`, `metrics.ipmiInstance` |
| Shelves | `enclosure` label (+ `instance` of the server it is attached to) | `metrics.enclosure`, `attachedTo` — the server's `device` |
| Switches | `switch` label = `SNMP_NAME` | `metrics.switch`; a second switch — a file in `/etc/default/sw-textfile.d/<name>.conf` |

Shelves of different models on one server: `HW_SHELVES="MODEL=label,MODEL=label"` in `/etc/default/hw-textfile`.
What the collector found for every device — the `cmd_hardware_items{kind,device,item}` metric in `/api/metrics`:
zeros for a device mean its `rack` entry did not match the Prometheus labels.

## Known limitations

- Two shelves of the **same model** on one server cannot be told apart by the collector.
- Disk SMART data is matched by device name (`sda`…) regardless of the server — with two servers that have disks this may mix up.
- SAS cables are drawn to the server's first shelf; lines to additional shelves are schematic.
- Installation is the `install.sh` wizard in a terminal; after that the site description can be edited in the web UI.
