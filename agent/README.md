# cmd-agent — the CMD agent

One static binary that tells a CMD hub what this server is. It **reports and nothing else**: there is no code
here that receives a command, so a security team can check that claim in the binary itself.

Standard library only — no dependencies to install, nothing to compile on the host, and it runs on old
distributions as well as new ones. **Linux and Windows**, one source tree: what differs is only where the
data is read from, and the hub sees the same snapshot either way.

## What it sends

| Group | What | Read from on Linux | Read from on Windows |
|---|---|---|---|
| Host | name, operating system | `hostname`, `/etc/os-release` | `hostname`, `Win32_OperatingSystem` |
| System | vendor, model, serial, SMBIOS UUID | `/sys/class/dmi/id`, `dmidecode` as a fallback | `Win32_ComputerSystem`, `Win32_BIOS`, `Win32_ComputerSystemProduct` |
| Network cards | name, MAC, link state | `/sys/class/net` (bridges, bonds, VLANs, veth and tap are left out) | `Win32_NetworkAdapter`, physical cards only |
| Disks | name, model, serial, WWN, size, rotational | `/sys/block`, `/dev/disk/by-id` | `Win32_DiskDrive` |
| Disk health | `ok` / `warn` / `fail` | `smartctl`, when it is installed (JSON of 7+, plain text of 6.x) | `smartctl` (`/dev/pdN`), when smartmontools is installed |

On Windows all of it comes back from **one** PowerShell call per snapshot — the system's own management data
(CIM, and `Get-WmiObject` on anything older than Server 2012), read the way the Linux side reads `dmidecode`:
a tool that is missing or refuses leaves a field empty instead of failing the snapshot. No module is
installed and nothing is downloaded.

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

### Windows

Build the binary once on the CMD host (there is nothing to install on the Windows machine itself), copy this
folder over — a share, a USB stick, RDP's own clipboard, whatever the site allows — and run the installer in
PowerShell **as an administrator**:

    ./build.sh amd64 windows                            # on the CMD host, once per version

    .\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-…

It installs `C:\Program Files\cmd-agent\cmd-agent.exe`, writes
`C:\ProgramData\cmd-agent\cmd-agent.conf`, locks that folder to Administrators and SYSTEM (this server's
own token lives there), enrols, sends the first snapshot and registers the scheduled task **CMD agent** —
at startup and then every hour, as SYSTEM, so no password is stored anywhere and the serial and the disks
are readable without anybody signed in.

| Flag | What it does |
|---|---|
| `-Hub URL` | the hub address; required |
| `-Token cmd-enrol-…` | the one-time invitation, exchanged for this server's own token |
| `-Device srv-01` | bind the server to a registry device straight away |
| `-IntervalSeconds 3600` | how often a snapshot is sent (60 … 86400) |
| `-Insecure` | accept a hub certificate that cannot be verified (self-signed, internal address) |
| `-CollectUser DOMAIN\reader` | make this machine a collector: it also reports the machines in `targets.conf` |
| `-Force` | overwrite the settings file and enrol again |
| `-Uninstall` | remove the task, the binary and the data folder |

Windows Server 2012 and newer, and Windows 10/11. A scheduled task rather than a Windows service is
deliberate: a service needs a dependency compiled into the binary, and this binary stays standard library
only — the same reason the Linux side uses a timer instead of a daemon.

**Metrics on Windows are not set up by this installer.** They need `windows_exporter` plus vmagent; the
inventory snapshots — what this server is, its disks, its cards — work without them. For a Windows that is
too old for the agent, or where nothing may be installed at all, the hub reads it over WMI/WinRM instead
(INSTALL.md, "Windows without an agent").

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
    cmd-agent collect                               read the machines of this site that cannot report themselves
    cmd-agent show                                  print what would be sent, send nothing
    cmd-agent version

## The collector — machines that cannot report themselves

Some machines will never run an agent: a Windows Server 2012 the agent is not built for, a box nothing may
be installed on, a server somebody else owns that everybody still has to see. One Windows machine at the
site reads them the way Windows reads Windows — **WMI over WinRM**, the same single query the agent runs on
itself — and sends the snapshots to the hub under each machine's own name.

Two things have to be true:

1. **The invitation was created as a collector one** (Settings → Agents, the *collector* box). The hub
   accepts a snapshot of another machine only from an agent an admin made a collector; every other agent may
   speak for itself alone, and a token that tries is refused with 403 and an audit line.
2. **The collector may read the targets.** Install it with an account that may:

       .\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-… -CollectUser 'DOMAIN\reader'

   The password is asked for once and written to `C:\ProgramData\cmd-agent\collect-password`, which only
   Administrators and SYSTEM can read; it is never put on a command line, where every user on the machine
   could see it in the process list. With no account the collector uses its own machine account, which is how
   a domain does it.

What to read is one per line in `targets.conf` (`C:\ProgramData\cmd-agent\targets.conf` on Windows,
`/etc/cmd-agent/targets.conf` on Linux):

    srv-old-01                             a Windows machine, over WMI/WinRM (the default)
    win://10.0.0.50    DOMAIN\reader    an account for this line alone
    redfish://10.0.0.9    root             a BMC: iDRAC, iLO, XCC — anything that answers Redfish
    snmp://10.0.0.2       public           a switch, a UPS, a PDU — the community after the address
    snmp://10.0.0.3                        community from CMD_COLLECT_COMMUNITY, or "public"

Everything after a `#` is a comment. The second field is the account for that line alone: a user name for
`win` and `redfish`, an SNMP community for `snmp`.

**A machine** becomes a server in CMD, with its own snapshot. **A BMC, a switch, a UPS or a PDU** becomes a
*device report*: what the box says it is (vendor, model, serial, firmware, the line it describes itself
with), which the registry turns into a proposal — a device to record, not a record written behind anybody's
back. What kind of box it is, is a guess from what it said, and a line that does not say stays "other" for a
person to decide; the description is shown next to the proposal so there is something to decide from.

Reading a BMC and an SNMP box is network and JSON, so **both builds do it**; reading a Windows machine needs
the Windows build. Metrics of those boxes are not this road: an exporter at the site plus vmagent already
does that, and a second way through the agent would be a worse copy of it.

A second scheduled task, **CMD agent collector**, runs `cmd-agent collect` on the same rhythm as the agent's
own snapshots. A machine that is off, refuses, or has no WinRM open is reported on stderr and the others are
still sent — a site is never fully in order, and a collector that gave up on the first failure would report
nothing at all.

On the target machine WinRM has to be reachable (`Enable-PSRemoting -Force` on it, or the domain's policy);
where only the older DCOM path is open, the collector falls back to `Get-WmiObject`, which is what an
untouched 2012 answers.

In CMD a collected machine looks like any other server — on the map, in the server list, in the registry's
discovery — and says who reports it. It has **no token of its own**: it never calls CMD, so there is nothing
it could authenticate with, and being listed gives it no rights. Revoke the collector and its machines stop
being updated.

## Settings — `/etc/default/cmd-agent`, on Windows `C:\ProgramData\cmd-agent\cmd-agent.conf`

| Key | Default | What it is |
|---|---|---|
| `CMD_HUB_URL` | — | hub address, `https://…`; required |
| `CMD_AGENT_DEVICE` | — | registry device id (slug) this server is, when it is already known |
| `CMD_AGENT_INTERVAL` | `3600` | seconds between snapshots in `run` mode (the hub may lower it in its answer) |
| `CMD_AGENT_SPOOL` | `/var/lib/cmd-agent/spool`, on Windows `…\cmd-agent\spool` | where snapshots wait while the hub is unreachable |
| `CMD_AGENT_TOKEN_FILE` | `/var/lib/cmd-agent/token`, on Windows `…\cmd-agent\token` | this server's own token, mode 600 — on Windows the folder is open to Administrators and SYSTEM only |
| `CMD_AGENT_INSECURE` | `0` | `1` accepts a hub certificate that cannot be verified (self-signed, internal address) |
| `CMD_COLLECT_TARGETS` | `…\cmd-agent\targets.conf` | the machines this collector reads, one per line |
| `CMD_COLLECT_USER` | — | the account that may read them (WinRM, Redfish); empty = the collector's own machine account |
| `CMD_COLLECT_COMMUNITY` | `public` | the SNMP community, when a line does not name one |
| `CMD_COLLECT_PASSWORD_FILE` | `…\cmd-agent\collect-password` | that account's password, in a file of its own |

Every key can also be given as an environment variable or a flag; the flag wins.

## Identity and security

- **One token per server.** An admin's enrolment token is used once and exchanged for a token of this server
  alone. The hub stores only the sha256 of either, so its database holds nothing that can be replayed.
- **A lost server is revoked on its own** (`DELETE /api/agents/<id>`) — no shared secret has to be rotated.
- **Outbound only.** The agent opens the connection; the server needs no open port.
- **A collector is granted, never claimed.** Reporting another machine takes an invitation an admin created
  as a collector one; the claim in the snapshot is not what decides it. A collected machine gets no token,
  so nothing it is listed with can be used to call CMD.
- **The answer carries settings, never commands.** That is the only channel from the hub.
- **Nothing is lost while the hub is down.** A snapshot that cannot be sent is spooled on disk and sent later,
  oldest first; the last 48 are kept.

## Metrics — vmagent next to the agent (Linux)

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
- **Metrics on Windows.** `windows_exporter` plus vmagent as a service; the inventory side is done.
- **Telemetry from a collected box** (a UPS's battery, a PDU's amps). Identity is reported; the numbers
  still travel the exporter road.
- **Disks behind a Windows storage controller.** `Win32_DiskDrive` shows the virtual disk, the same blind
  spot as a hardware RAID on Linux.

## Build

    ./build.sh                  # linux/amd64 into dist/, with a .sha256 beside it
    ./build.sh arm64            # linux/arm64
    ./build.sh amd64 windows    # windows/amd64, as cmd-agent-<version>-windows-amd64.exe
    ./build.sh all              # all three

Go is used if it is installed, otherwise the build runs in the `golang` container, as the app's build does.
`CGO_ENABLED=0`, so the result depends on no library on the host — and the Windows binary is built on the
CMD host too, so the machine being installed needs no compiler of its own.

The platform split is in the file names: `inventory_linux.go` / `inventory_windows.go`,
`osrelease_linux.go` / `osrelease_windows.go`, `paths_linux.go` / `paths_windows.go`. Everything else —
the snapshot's shape, the client, the spool, enrolment — is shared, so a change to how the agent talks to
the hub cannot drift between the two platforms.
