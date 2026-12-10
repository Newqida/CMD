# Conventions

Rules every part of Command Center follows — the app, the collectors in `deploy/` and the scripts on hosts.
Nothing in the code may assume one particular site: a site is described in `site.json` (and the Setup page),
everything else is discovered.

## Metric names

Metrics produced by CMD's own collectors start with `cmd_<collector>_`:

| Collector | Prefix | Textfile |
|---|---|---|
| `deploy/exporters/hw-textfile` — disk shelf, SAS links, hardware RAID, BMC reachability | `cmd_hw_` (`cmd_hw_enclosure_*`, `cmd_hw_sas_*`, `cmd_hw_raid_*`, `cmd_hw_bmc_*`) | `cmd_hw.prom` |
| `deploy/exporters/sw-textfile` — managed switch over SNMP | `cmd_switch_` | `cmd_switch.prom` |
| `deploy/exporters/flow-exporter` — "who talks to whom" through the gateway | `cmd_flow_` | `cmd_flow.prom` |
| CMD itself (`/api/metrics`) | `cmd_` + the component: `cmd_collector_*` (in-process collectors), `cmd_agg_*` (live data store and its SSE stream), `cmd_http_*`, `cmd_proxmox_*`, `cmd_prometheus_*`, `cmd_hardware_*` | — |

Units go into the name as Prometheus recommends (`_bytes`, `_seconds`, `_celsius`, counters end with `_total`).
Vendor names are not part of metric or field names: `bmc`, not `idrac`; `raid`, not `perc`.

## Settings on hosts

- Every script installed on a host reads its settings from `/etc/default/<script name>`, shell `KEY=value`.
- The defaults are safe: a feature that is not configured is refused, not guessed.
- Reinstalling never overwrites the settings file.
- Scripts that CMD calls over SSH are named `cc-*` and are bound to their key with a forced command in `authorized_keys`.

## What is discovered, not configured

| What | From |
|---|---|
| Containers and VMs, tasks, storages, ZFS pools and their vdevs, LVM, the root disk | the Proxmox API |
| Which storage lives on which pool / volume group | Proxmox storage config + host mount points |
| The role of a disk (system, raidz, mirror, special, log, cache…) | the storage layout, matched by serial number; a `disk_role` label in `prometheus.yml`, if set, wins |
| The node_exporter instance of a CT/VM | `inventory.json` (`scripts/audit.sh`), otherwise the Prometheus target at the machine's IP |
| Which tools run on the gateway (nginx, Traefik, HAProxy, fail2ban, CrowdSec, WireGuard…) | their exporters / interfaces |
| Which modules can be enabled | the metrics present in Prometheus (`scripts/discover.py`) |

## Text

- Code, comments, script output and documentation in the repository — English.
- UI strings only through `app/messages/{en,ru,pl}.json`; terms that are normally left in English (Cores, Disk I/O, scrub, vdev…)
  are not translated.
- Hardware and site specifics (device models, addresses, names) belong in `site.json`, device templates
  (`app/src/devices/templates`) or examples — never in the code.
