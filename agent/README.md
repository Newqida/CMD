# cmd-agent — the CMD agent

One static binary that tells a CMD hub what this server is. It **reports and nothing else**: there is no code
here that receives a command, so a security team can check that claim in the binary itself.

Standard library only — no dependencies to install, nothing to compile on the host, and it runs on old
distributions as well as new ones.

## What it sends

| Group | What | Read from |
|---|---|---|
| Host | name, operating system | `hostname`, `/etc/os-release` |
| System | vendor, model, serial, SMBIOS UUID | `/sys/class/dmi/id`, `dmidecode` as a fallback |
| Network cards | name, MAC, link state | `/sys/class/net` (bridges, bonds, VLANs, veth and tap are left out) |
| Disks | name, model, serial, WWN, size, rotational | `/sys/block`, `/dev/disk/by-id` |
| Disk health | `ok` / `warn` / `fail` | `smartctl`, when it is installed (JSON of 7+, plain text of 6.x) |

Snapshot format: version 5 (`app/src/lib/registry/snapshot.ts`), a superset of the version 4 that the older
shell script `deploy/host/cmd-sync` sends. The hub keeps the latest snapshot per host and feeds it to the
equipment registry's discovery.

Optional tools (`dmidecode`, `smartctl`) only add fields. Without them the snapshot is still sent.

## Install

On the hub: an admin opens **Settings → Agents** and creates an invitation (single-use or for N servers,
expires within a day; the same thing over the API is `POST /api/agents/tokens`). The token is shown once, with
the ready command next to it. Then on the server:

    ./build.sh                                          # once, produces dist/cmd-agent-<version>-linux-amd64
    ./fetch-vmagent.sh                                  # once, if you also want metrics (see below)
    sudo ./install.sh --hub https://cmd.example.com --token cmd-enrol-…

That installs `/usr/local/bin/cmd-agent`, writes `/etc/default/cmd-agent`, exchanges the one-time token for
this server's own token (`/var/lib/cmd-agent/token`), sends the first snapshot and enables an hourly
systemd timer. Running it again changes nothing unless `--force` is given.

| Flag | What it does |
|---|---|
| `--hub URL` | the hub address; required |
| `--token cmd-enrol-…` | the one-time invitation, exchanged for this server's own token |
| `--device srv-01` | bind the server to a registry device straight away |
| `--insecure` | accept a hub certificate that cannot be verified (self-signed, internal address) |
| `--no-metrics` | inventory only: do not set vmagent up |
| `--scrape host:port` | one more local exporter for vmagent to read; may be given several times |
| `--metrics-queue 2GB` | how much queue may sit on disk while the hub is unreachable (default 1GB) |
| `--force` | overwrite the settings files and enrol again |

Without systemd, run `cmd-agent once` from cron, or `cmd-agent run` as a service; metrics then need vmagent
started by hand (the flags are in `cmd-vmagent.service`).

## Commands

    cmd-agent enrol --hub URL --token cmd-enrol-…   exchange a one-time token for this server's own
    cmd-agent once                                  collect and send one snapshot
    cmd-agent run                                   the same on a timer, until stopped
    cmd-agent show                                  print what would be sent, send nothing
    cmd-agent version

## Settings — `/etc/default/cmd-agent`

| Key | Default | What it is |
|---|---|---|
| `CMD_HUB_URL` | — | hub address, `https://…`; required |
| `CMD_AGENT_DEVICE` | — | registry device id (slug) this server is, when it is already known |
| `CMD_AGENT_INTERVAL` | `3600` | seconds between snapshots in `run` mode (the hub may lower it in its answer) |
| `CMD_AGENT_SPOOL` | `/var/lib/cmd-agent/spool` | where snapshots wait while the hub is unreachable |
| `CMD_AGENT_TOKEN_FILE` | `/var/lib/cmd-agent/token` | this server's own token, mode 600 |
| `CMD_AGENT_INSECURE` | `0` | `1` accepts a hub certificate that cannot be verified (self-signed, internal address) |

Every key can also be given as an environment variable or a flag; the flag wins.

## Identity and security

- **One token per server.** An admin's enrolment token is used once and exchanged for a token of this server
  alone. The hub stores only the sha256 of either, so its database holds nothing that can be replayed.
- **A lost server is revoked on its own** (`DELETE /api/agents/<id>`) — no shared secret has to be rotated.
- **Outbound only.** The agent opens the connection; the server needs no open port.
- **The answer carries settings, never commands.** That is the only channel from the hub.
- **Nothing is lost while the hub is down.** A snapshot that cannot be sent is spooled on disk and sent later,
  oldest first; the last 48 are kept.

## Metrics — vmagent next to the agent

Metrics are not this binary's job, and that is deliberate: the agent sends inventory, metrics travel as
Prometheus remote-write from `vmagent`, which already does the on-disk queue, the retries and the relabelling.
`fetch-vmagent.sh` takes that binary out of the container image CMD already pulls (no download if Docker is
there; the release tarball with its sha256 is the fallback), and `install.sh` sets it up:

| File | What it is |
|---|---|
| `/usr/local/bin/vmagent` | the binary, unchanged upstream |
| `cmd-vmagent.service` | the service, as user `cmd-vmagent` — no root, no capabilities, read-only system |
| `/etc/cmd-vmagent/scrape.yml` | what to scrape: `127.0.0.1` only, so nothing is opened to the network |
| `/etc/default/cmd-vmagent` | hub address, token file, queue size, extra flags |
| `/var/lib/cmd-vmagent/queue` | where metrics wait while the hub is unreachable |

The secret is not duplicated: the agent's token file becomes `640 root:cmd-agent` and vmagent reads it
through the group. A re-enrol keeps those permissions and restarts vmagent with the new token.

The push goes to `POST /api/agent/metrics` on the hub, which asks the app whether the token belongs to a live
agent and then stamps `cmd_agent` and `cmd_host` on every series itself — a server cannot write metrics as
another server. Revoking the agent stops its metrics with the same button that stops its snapshots.

`node_exporter` is not part of CMD: install it from your distribution's package and leave it on
`127.0.0.1:9100`.

## Not here yet

- **Disks behind a hardware RAID controller.** Only the virtual disk is visible in `/sys`; the drives
  themselves need the vendor tool (`perccli`, `storcli`, `ssacli`).
- **A disk with no serial anywhere** is reported with its WWN in the serial field, because the registry tracks
  a disk by whatever identifies it. If such a disk is also seen by another source under a real serial, it can
  appear twice until the hub matches disks by serial *or* WWN.
- **Events** (a disk gone, a link down) as they happen, with their own queue.
- **Platform adapters** (Proxmox, libvirt, Docker) and the collector mode (Redfish, IPMI, SNMP, vCenter).

## Build

    ./build.sh            # linux/amd64 into dist/, with a .sha256 beside it
    ./build.sh arm64      # linux/arm64

Go is used if it is installed, otherwise the build runs in the `golang` container, as the app's build does.
`CGO_ENABLED=0`, so the result depends on no library on the host.
