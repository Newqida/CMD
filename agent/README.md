# cmd-agent — the CMD agent

One static binary that tells a CMD hub what this server is. It **reports and nothing else**: there is no code
here that receives a command, so a security team can check that claim in the binary itself.

Standard library only — no dependencies to install, nothing to compile on the host, and it runs on old
distributions as well as new ones. **Linux, Windows and macOS**, one source tree: what differs
is only where the data is read from, and the hub sees the same snapshot whichever machine sent it.

## What it sends

A fourth column would make this table unreadable, so macOS is listed under "macOS" further down: the
groups are the same, read with `sysctl`, `ioreg`, `diskutil` and `sw_vers`.

| Group | What | Read from on Linux | Read from on Windows |
|---|---|---|---|
| Host | name, operating system | `hostname`, `/etc/os-release` | `hostname`, `Win32_OperatingSystem` |
| System | vendor, model, serial, SMBIOS UUID | `/sys/class/dmi/id`, `dmidecode` as a fallback | `Win32_ComputerSystem`, `Win32_BIOS`, `Win32_ComputerSystemProduct` |
| Network cards | name, MAC, link state | `/sys/class/net` (bridges, bonds, VLANs, veth and tap are left out) | `Win32_NetworkAdapter`, physical cards only |
| Disks | name, model, serial, WWN, size, rotational | `/sys/block`, `/dev/disk/by-id` | `Win32_DiskDrive` |
| Parts | processors, memory modules, power supplies | `dmidecode`; without it only the processors, from `/proc/cpuinfo` | `Win32_Processor`, `Win32_PhysicalMemory` |
| Disk health | `ok` / `warn` / `fail` | `smartctl`, when it is installed (JSON of 7+, plain text of 6.x) | `smartctl` (`/dev/pdN`), when smartmontools is installed |

On Windows all of it comes back from **one** PowerShell call per snapshot — the system's own management data
(CIM, and `Get-WmiObject` on anything older than Server 2012), read the way the Linux side reads `dmidecode`:
a tool that is missing or refuses leaves a field empty instead of failing the snapshot. No module is
installed and nothing is downloaded.

Snapshot format: version 5 (`app/src/lib/registry/snapshot.ts`), a superset of the version 4 that the older
shell script `deploy/host/cmd-sync` sends. The hub keeps the latest snapshot per host and feeds it to the
equipment registry's discovery.

Optional tools (`dmidecode`, `smartctl`) only add fields. Without them the snapshot is still sent.

### Events — the moment, not the state

A snapshot answers "what is this server now". That is a different question from "when did the disk go", and
the second one is the one somebody asks at three in the morning: a dead disk and a dying backplane look the
same in a snapshot and nothing alike in a history.

So the agent keeps the last snapshot it managed to send (`last-snapshot.json`), compares the next one
against it (`events.go`) and sends what differs to `POST /api/agent/events`, each event carrying the moment
it was noticed on this machine — not the hour the hub heard about it.

| Event | When | Weight |
|---|---|---|
| `disk-gone` | a disk that was there is not | bad |
| `disk-new` | a disk that was not there is | information |
| `disk-health` | SMART says something else than last time | by the new value |
| `link-down` / `link-up` | a card's link changed | a warning / information |
| `nic-gone` / `nic-new` | a card by MAC appeared or disappeared | a warning / information |
| `chassis-changed` | the firmware describes other iron under this hostname | a warning |

What it deliberately does **not** report: the first snapshot of a server's life (everything would be "new",
which is noise); a disk whose kernel name moved while its serial stayed (the same disk, re-enumerated); a
health field that stopped being read because `smartctl` went missing (that is not a disk getting better);
a chassis field that was empty and now has a value (that is `dmidecode` arriving, not new iron); and a link
that went to `unknown`, which is what a virtual interface says about itself.

Events have a queue of their own next to the snapshot queue (`spool/events`), so a hub that was down loses
none of them. They are sent only after the snapshot they were worked out from got through: that way a failed
send means the same changes are found again next time instead of being reported twice. Guests stopping and
starting will arrive with the platform adapters — the agent cannot see a hypervisor yet.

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

### macOS

A Mac is a server like any other here: the same binary, the same enrolment, the same snapshot — launchd in
place of systemd. The one command works on a Mac as it does on Linux, because the bootstrap the hub serves
recognises the system it lands on:

    curl -fsSL https://cmd.example.com/install | sudo sh -s -- --token cmd-enrol-…

By hand, with the folder copied from the hub:

    ./build.sh arm64 darwin                             # on the hub: Apple Silicon (amd64 for an Intel Mac)
    ./fetch-vmagent.sh arm64 darwin                     # once, if you also want metrics
    sudo ./install-macos.sh --hub https://cmd.example.com --token cmd-enrol-…

Where things land:

| What | Where |
|---|---|
| binary | `/usr/local/bin/cmd-agent` |
| settings | `/usr/local/etc/cmd-agent.conf` |
| token, certificate, spool | `/usr/local/var/lib/cmd-agent/` (mode 700) |
| launchd jobs | `/Library/LaunchDaemons/com.command-center.agent[-power].plist` |
| logs | `/usr/local/var/log/cmd-agent.log` |
| a copy to re-run or remove with | `/opt/cmd-agent/` |

What a Mac answers with, instead of `/sys` and `dmidecode`: `sysctl -n hw.model` for the model, `ioreg` for
the serial the warranty is written against and the hardware UUID, `diskutil info -all` for the disks,
`sw_vers` for the system. SMART needs `brew install smartmontools`, as it needs the package on Linux.

Two honest differences from Linux. The agent runs as root under launchd and has no sandbox of systemd's
kind — macOS has nothing equivalent to offer, so what restrains it is the code: it writes its own folder
and nothing else. And `vmagent`, where metrics are turned on, runs as root as well rather than under an
account of its own, because creating one with `dscl` would be a second thing to maintain for no gain in
what it can reach: localhost scraping and one outbound connection.

Removal is one command, and it takes everything this installer wrote with it:

    sudo /opt/cmd-agent/install-macos.sh --uninstall

## Commands

    cmd-agent enrol --hub URL --token cmd-enrol-…   exchange a one-time token for this server's own
    cmd-agent once                                  collect and send one snapshot
    cmd-agent run                                   the same on a timer, until stopped
    cmd-agent collect                               read the machines of this site that cannot report themselves
    cmd-agent power                                 carry out one power request, if the hub has one waiting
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

## Sources — what the collector reads with a login typed in CMD

`targets.conf` is a file on the collector. A Proxmox host, a switch or a management controller needs none: an administrator lists it on the
site's page in CMD, with an address and a login (INSTALL.md, "A Proxmox host, a switch or an iDRAC with nothing
installed on it"), and `cmd-agent sources` reads it — the service `cmd-agent-sources`, enabled by `install.sh` when the hub says
this machine is a collector.

- **The hub hands over an address, a kind and a sealed password; nothing else.** There is no command among it. The
  agent knows how to read — GET on the Proxmox API and on Redfish, SNMP get/walk, IPMI sensor records at the USER
  privilege. It changes only what is listed under "What it may do" below, and root of this machine can forbid each.
- **The password is sealed to this collector.** Its key is made here (`/var/lib/cmd-agent/sources.key`, mode 600) and
  never leaves; the hub has only the public half. The address and the user are part of the seal, so an altered row
  does not open. A collector enrolled afresh has another key, and CMD asks for the passwords again.
- **The certificate of a Proxmox or a Redfish controller is pinned** at the first connection (`source-<id>.pin`). If it changes, the password
  is not sent, and the page says so.
- **Loopback and link-local addresses are refused**, whatever the hub says.
- What is read, and how often: state, guests, storages and the host's traffic every 5 seconds, and so are the ports of
  a switch and the sensors of a controller; tasks every minute; SMART every 2 minutes, two disks at a time; the list of
  disks, ZFS and LVM every 5 minutes; guests' configuration (without their passwords) every 30 minutes. An answer goes
  to the hub as soon as it is in. A box that takes long to answer is asked less often: it rests for twice as long as it
  took. One that refuses the login is tried again after 30 seconds, so that its account is not locked.

- **Disk shelves.** When the collector is a container on the very Proxmox it reads, it also sends which bay of which
  enclosure each disk stands in (`/sys/class/enclosure`, readable from a container). An agent on the host sends the
  same with its snapshot.
- **The host's own figures.** Such a collector also sends what no API of Proxmox gives and the shared kernel shows to a
  container: the load of every thread, the temperature of every core, the counters of the disks and of the ZFS datasets.
  Disks behind a hardware RAID controller are not among them: an agent on the host reads those (below), or the
  server's iDRAC / iLO over Redfish, asked every 5 minutes.

`cmd-agent sources --check` says whether this agent has anything to do there.

### What it may do: fans, backups, its own update

Each is off in CMD until an admin turns it on there; nothing has to be typed on the machine. Its root has the last word all
the same: `off` forbids it whatever CMD asks, `on` allows it again. The word is read every round, so no restart is needed.

| Command that forbids it | What CMD may do otherwise | Setting it writes |
|---|---|---|
| `/usr/local/bin/cmd-agent fans off` | set the fan speed of a server whose iDRAC / iLO / BMC this machine reads, once an admin turned it on in Setup → Modules | `CMD_AGENT_FANS` |
| `/usr/local/bin/cmd-agent ports off` | change a port of a switch this collector reads: on or off, its name, its VLAN, power over Ethernet, each time an admin asks for it on the page of the switch | `CMD_AGENT_PORTS` |
| `/usr/local/bin/cmd-agent bmc-power off` | turn on, turn off or restart a server whose iDRAC / iLO this collector reads, when an admin asks for it on the page of the server | `CMD_AGENT_BMC_POWER` |
| `/usr/local/bin/cmd-agent backups off` | start the backups planned on the Backups page on a Proxmox this collector reads | `CMD_AGENT_BACKUPS` |
| `/usr/local/bin/cmd-agent update off` | have this machine fetch a newer agent from its hub (the *Update* button in Settings → Agents) | `CMD_AGENT_REMOTE_UPDATE` |

**Ports of a switch.** The login has to be one that may write: a community for writing beside the one for reading, or an
SNMPv3 user. The port this collector itself is heard on, and the one its router is behind, cannot be turned off, moved to
another VLAN or left without power from CMD: the switch would be out of reach. Some switches keep a change only until they
restart; save the configuration in their console.

**A controller in reserve.** A server whose agent reads the controller from inside needs no reading over the network. Its
iDRAC / iLO in Sources is then only checked every ten minutes. When the agent falls silent, it is read in full, and the
server can be turned on or restarted from its page.

**Fans.** At least 20 %. They go back to automatic when the switch is turned off, on overheating, when the sensors
cannot be read three times in a row, when the hub is silent for five minutes and when the service stops. The login of
the controller needs its administrator role.

| Controller | How |
|---|---|
| Dell, 11th to 13th generation, iDRAC9 up to 3.30 | IPMI, a fixed speed |
| Dell, newer iDRAC9 | Redfish, the lowest speed; the controller still raises it by itself |
| Supermicro | IPMI, a fixed speed |
| HPE iLO 5 and 6 | Redfish, the lowest speed |
| Lenovo XCC, HPE iLO 4 and older | not possible |

**Backups.** An ordinary `vzdump`, one guest at a time, marked `[CMD <plan>]` in its notes. Only copies with the mark of
the plan that just ran are removed, past the number it keeps. The account needs `VM.Backup` and
`Datastore.AllocateSpace` besides `PVEAuditor` (INSTALL.md, "Own backups").

## Disks behind a RAID controller

`cmd-agent disks`, every two minutes (`cmd-agent-disks.timer`; on Windows the task "CMD agent disks"), sends the health
of the disks the system cannot see itself. It uses what is installed and installs nothing: `smartctl` (`megaraid`,
`cciss`), `storcli` / `perccli`, `ssacli`. `CMD_RAID_TOOL` names a tool that lies elsewhere; `cmd-agent disks --check` says what was
found. On Windows ordinary disks are read by its own cmdlets, and those behind a controller need the vendor's tool.

## Settings — `/etc/default/cmd-agent`, on Windows `C:\ProgramData\cmd-agent\cmd-agent.conf`

| Key | Default | What it is |
|---|---|---|
| `CMD_HUB_URL` | — | hub address, `https://…`; required |
| `CMD_AGENT_DEVICE` | — | registry device id (slug) this server is, when it is already known |
| `CMD_AGENT_INTERVAL` | `3600` | seconds between snapshots in `run` mode (the hub may lower it in its answer) |
| `CMD_AGENT_SPOOL` | `/var/lib/cmd-agent/spool`, on Windows `…\cmd-agent\spool` | where snapshots wait while the hub is unreachable |
| `CMD_AGENT_TOKEN_FILE` | `/var/lib/cmd-agent/token`, on Windows `…\cmd-agent\token` | this server's own token, mode 600 — on Windows the folder is open to Administrators and SYSTEM only |
| `CMD_AGENT_INSECURE` | `0` | `1` accepts a hub certificate that cannot be verified (self-signed, internal address) |
| `CMD_BMC_INSECURE` | as `CMD_AGENT_INSECURE` | `1` accepts the self-signed certificates of BMCs (Redfish) without touching the hub's check; `0` checks them. Set `CMD_AGENT_INSECURE=0` and this to `1` to read self-signed BMCs while the hub stays verified. The agents' own listener is checked against the hub's CA whatever either says |
| `CMD_AGENT_MTLS` | `1` | `0` turns mutual TLS off for this server — the token alone. For a network whose proxy opens TLS, where a client certificate cannot survive |
| `CMD_AGENT_URL` | — | the agents' own listener on the hub, `https://…:48100`. Empty: taken from the enrolment answer and kept in `hub-mtls-url` |
| `CMD_AGENT_CERT_FILE` | `/var/lib/cmd-agent/client.crt` | the certificate the hub signed for this server |
| `CMD_AGENT_KEY_FILE` | `/var/lib/cmd-agent/client.key` | its private key, mode 640 — never sent anywhere |
| `CMD_AGENT_CA_FILE` | `/var/lib/cmd-agent/hub-ca.crt` | the hub's own CA, the only root these calls trust |
| `CMD_AGENT_LAST_SNAPSHOT` | `/var/lib/cmd-agent/last-snapshot.json` | what the next snapshot is compared against, to notice events. An empty value turns the comparison, and the events, off |
| `CMD_COLLECT_TARGETS` | `…\cmd-agent\targets.conf` | the machines this collector reads, one per line |
| `CMD_COLLECT_USER` | — | the account that may read them (WinRM, Redfish); empty = the collector's own machine account |
| `CMD_COLLECT_COMMUNITY` | `public` | the SNMP community, when a line does not name one |
| `CMD_COLLECT_PASSWORD_FILE` | `…\cmd-agent\collect-password` | that account's password, in a file of its own |
| `CMD_AGENT_POWER` | `0` | `on` lets this collector carry out power requests for the BMCs it reads. Without it the agent never even asks the hub whether one is waiting |
| `CMD_AGENT_POWER_INTERVAL` | `30` | seconds between those questions in `run` mode; the `cmd-agent-power.timer` does the same without a daemon |
| `CMD_AGENT_SOURCES` | `on` | `off` keeps this collector from reading the sources listed in CMD |
| `CMD_AGENT_FANS` | `on` | `off` forbids CMD to set the fan speed of the servers this machine reads; `/usr/local/bin/cmd-agent fans off` writes it |
| `CMD_AGENT_PORTS` | `on` | `off` forbids CMD to change the ports of the switches this collector reads; `/usr/local/bin/cmd-agent ports off` writes it |
| `CMD_AGENT_BMC_POWER` | `on` | `off` forbids CMD to control the power of servers through the controllers this collector reads; `/usr/local/bin/cmd-agent bmc-power off` writes it |
| `CMD_AGENT_BACKUPS` | `on` | `off` forbids CMD to start backups on the Proxmox hosts this collector reads; `/usr/local/bin/cmd-agent backups off` writes it |
| `CMD_AGENT_REMOTE_UPDATE` | `on` | `off` forbids updating this agent from the hub; `/usr/local/bin/cmd-agent update off` writes it |
| `CMD_RAID_TOOL` | — | the path of `storcli`, `perccli` or `ssacli` when it is not where it usually is |

Every key can also be given as an environment variable or a flag; the flag wins.

## Identity and security

- **One token per server.** An admin's enrolment token is used once and exchanged for a token of this server
  alone. The hub stores only the sha256 of either, so its database holds nothing that can be replayed.
- **A lost server is revoked on its own** (`DELETE /api/agents/<id>`) — no shared secret has to be rotated.
- **Outbound only.** The agent opens the connection; the server needs no open port.
- **A collector is granted, never claimed.** Reporting another machine takes an invitation an admin created
  as a collector one; the claim in the snapshot is not what decides it. A collected machine gets no token,
  so nothing it is listed with can be used to call CMD.
- **Mutual TLS, both factors.** At enrolment the agent makes its own key, sends a certificate request and
  gets back a certificate with its agent id in the subject; the key never leaves the machine. From then on
  every call carries the certificate **and** the token — something the server has and something it knows,
  so one of them leaking is not access. The certificate lives 90 days and the agent renews it by itself two
  thirds of the way through, presenting the one it is still holding. A certificate that did expire has no way
  back in: the server enrols again with a new invitation, which somebody can see and fix.
  Certificate-carrying calls go to the hub's agents-only listener (`CMD_AGENT_URL`), because switching on
  client certificates for the port people open in a browser would make every browser ask for one.
- **Token-only mode stays, on purpose.** Three things lead to it: `CMD_AGENT_MTLS=0` on the agent, a hub
  with no certificate authority of its own, and a hub whose admin has not named the agents' listener
  (`CMD_AGENT_URL`) — that hub signs nothing, because a certificate with nowhere to present it would lock
  the agent out of everything. Each of them leaves the server reporting with its
  token over ordinary TLS, and such a server is marked as "token only" in Settings → Agents, so it is
  visible rather than forgotten. Half the corporate networks in the world open TLS at the proxy, and a
  platform that cannot be installed in them is not a platform.
- **Revocation needs no lists.** The hub checks that the agent behind a certificate is still in its table
  and not revoked, so the revoke button works instantly and there is no CRL or OCSP anywhere in CMD.
- **The answer carries settings, never commands.** That is the only channel from the hub.
- **Nothing is lost while the hub is down.** A snapshot that cannot be sent is spooled on disk and sent later,
  oldest first; the last 48 are kept.

## The private link

If the hub runs a WireGuard endpoint, enrolling hands this server a place in it alongside the client
certificate: the agent writes `/etc/wireguard/cmd0.conf` (mode 600) and, when `wg-quick` is installed here,
brings the interface up and enables it at boot. Only the hub's address is routed through the tunnel —
nothing else on the machine is touched.

`install.sh` finishes the job: when enrolment left a `cmd0.conf`, it installs `wireguard-tools` from the
distribution's repository (apt, dnf, yum, zypper, pacman, apk), brings `cmd0` up and enables
`wg-quick@cmd0`; running it again does the same for a server enrolled before. `--no-vpn` — or
`CMD_AGENT_VPN=0` in `/etc/default/cmd-agent` — turns the hub's offer down. Enrolled by hand with
`cmd-agent enrol` and no WireGuard here, the agent writes the configuration, says so, and carries on over the
address it already has; the deb and rpm packages recommend `wireguard-tools`. `--uninstall` takes `cmd0` down
and removes its configuration. Enrolling again replaces the
configuration, because the hub issues a new key pair each time and stops letting the old one in.

## Metrics — vmagent next to the agent (Linux and macOS)

Metrics are not this binary's job, and that is deliberate: the agent sends inventory, metrics travel as
Prometheus remote-write from `vmagent`, which already does the on-disk queue, the retries and the relabelling.
`fetch-vmagent.sh` takes that binary out of the container image CMD already pulls (no download if Docker is
there; the release tarball with its sha256 is the fallback), and `install.sh` sets it up:

| File | What it is |
|---|---|
| `/usr/local/bin/vmagent` | the binary, unchanged upstream |
| `cmd-vmagent.service` | the service, as user `cmd-vmagent` — no root, no capabilities, read-only system |
| `/etc/cmd-vmagent/scrape.yml` | what to scrape, every 5 seconds: `127.0.0.1` only, so nothing is opened to the network. An update turns the 30 seconds of agents before 0.5.0 into 5 and leaves any other interval alone |
| `/etc/default/cmd-vmagent` | hub address, token file, queue size, extra flags |
| `/var/lib/cmd-vmagent/queue` | where metrics wait while the hub is unreachable |

The secret is not duplicated: the agent's token file becomes `640 root:cmd-agent` and vmagent reads it
through the group. A re-enrol keeps those permissions and restarts vmagent with the new token.

The push goes to `POST /api/agent/metrics` on the hub, which asks the app whether the token belongs to a live
agent and then stamps `cmd_agent` and `cmd_host` on every series itself — a server cannot write metrics as
another server. Revoking the agent stops its metrics with the same button that stops its snapshots.

`node_exporter` is not part of CMD and is not written here — and vmagent carries nothing until something
answers on `127.0.0.1:9100`, so `install.sh` installs it: the distribution's own package where there is
one, otherwise the upstream release pinned and checked against its SHA-256
(`install-node-exporter.sh`, which also runs on its own).

| | |
|---|---|
| where it listens | `127.0.0.1:9100`. CMD reads it from the machine itself and pushes; `CMD_NODE_EXPORTER_LISTEN=0.0.0.0:9100` widens it for somebody else's Prometheus |
| textfiles | `/var/lib/node_exporter/textfile` — the same folder `deploy/install-exporter.sh` writes CMD's own collectors into, so a disk shelf or a switch reaches the graphs through the same exporter |
| when something already answers on 9100 | nothing is installed, nothing is changed. A machine that is monitored already keeps its own arrangement |
| to decline it | `--no-node-exporter`, or `CMD_NODE_EXPORTER=0` |

This was a line of output asking the admin to go and install something, and that is the kind of step that
does not get done: the server appeared in CMD with its iron and no graphs.

The iron's own sensors are two more exporters, also not CMD's: `ipmi_exporter` (fans, inlet and CPU
temperatures, watts, power supplies — from the BMC) and `smartctl_exporter` (every disk's health,
temperature, power-on hours, wear, reallocated and pending sectors, CRC errors). `install.sh` runs
`install-hw-exporters.sh` after node_exporter; it fetches both from their upstream releases, pinned and
checked against their SHA-256, installs freeipmi and smartmontools from the distribution where missing, and
adds both to `/etc/cmd-vmagent/scrape.yml`. Infrastructure draws what they report on the server's front
and back.

| | |
|---|---|
| where they listen | `127.0.0.1:9290` (IPMI) and `127.0.0.1:9633` (SMART), loopback only |
| what runs | `cmd-ipmi-exporter.service`, `cmd-smartctl-exporter.service` — CMD's own names, so an exporter the machine already had is never touched |
| skipped | a virtual machine or a container (its host has the sensors); IPMI on a machine with no BMC (`/dev/ipmi0`); a port that already answers is left alone and only read |
| to decline it | `--no-hw-exporters`, or `CMD_HW_EXPORTERS=0` |
| later, on its own | `sudo bash /opt/cmd-agent/install-hw-exporters.sh` (`--uninstall` takes them away) |

## Updating

A new CMD on the hub does not reach the servers by itself: nothing can be pushed to an agent, it asks. Settings → Agents
marks the servers that are behind; the *Update* button there leaves a wish that the agent picks up with its next report and
carries out by `cmd-agent-update.path`, with the same script and the same checks as by hand. Agents before 0.7.0 do not know
it; for them, and by hand:

```bash
curl -fsSL https://cmd.example.com/install | sh -s -- --update   # any enrolled Linux server, however old its agent
# a server with a client certificate, wherever it is — through the tunnel when it has one:
(cd /var/lib/cmd-agent && curl -fsSL --cacert hub-ca.crt "$(cat hub-mtls-url)/install") | sh -s -- --update
cmd-agent-update                # the same from then on; --check only says, --force installs again
cmd-agent-update --auto on      # look once a day (a systemd timer on this server); --auto off
```

No invitation is needed. The token, the certificate, `/etc/default/cmd-agent` and `scrape.yml` stay, and so do
the answers given at install time: a server without metrics gets none, exporters declined stay declined.

The files come from the address the agent already reports to. A server in another network cannot open the hub's
ordinary address, but it does reach the agents' port through the private link, and there the hub's certificate is
checked against the CA the server got at enrolment. Without a certificate, or with a hub that does not serve the
files there, the ordinary address is used.

**Automatic updates are off by default.** With them on, whoever controls the hub decides what runs as root on
this server; on a server without a client certificate, over plain http, so does anybody on the path. That is this machine's administrator to accept,
which is why the switch is here and not in the hub. The download is checked against the hub's own checksum:
that catches a torn file, not a dishonest hub.

What the hub hands out has a name — the agent's version and a hash of every file that travels with it
(`/install/linux-amd64.revision`) — so a new script counts as an update even when the binary did not change.
`install.sh --update` on the hub rebuilds the binaries it serves (`agent/build.sh refresh`); packages are
rebuilt with `package.sh` and updated by the package manager, Windows and macOS by running their installer again.

## Re-installing, and taking it off again

Running `install.sh` on a server that already has the agent needs no flags. It looks at what is actually
there and decides:

- the hub address has changed → one line of `/etc/default/cmd-agent` is rewritten and the server enrols
  again (an invitation is needed for that, as always);
- the token no longer works, because the server was revoked in CMD or the token belongs to another hub →
  it says so and enrols again when `--token` is given;
- everything is in order → nothing is touched.

`--force` still exists, and now means only "rewrite the settings file and scrape.yml too".

```bash
cd /opt/cmd-agent && ./install.sh --hub https://cmd.example.com --token cmd-enrol-…   # re-install / mend
cd /opt/cmd-agent && ./install.sh --uninstall                                          # remove everything
./cleanup.sh                        # what --uninstall runs. Needs only itself — copy it to
                                    # a server where /opt/cmd-agent is gone. --node-exporter takes :9100 too
```

A copy of the folder this install was made from is kept in `/opt/cmd-agent`, because the one-command
install runs from a temporary folder that is gone a second later — without the copy there is nothing left
to re-run. `--uninstall` removes the binary, the units, the settings, the token, the certificate, the
spool and that copy; it does not remove the server from CMD, which is said out loud, because only revoking
it there closes its access.

## Packages, and installing a fleet

`./package.sh` builds `.deb` and `.rpm` into `dist/`, for both architectures of each — the hub serves all
four beside the binary (`/install/cmd-agent-amd64.deb`, `-arm64.deb`, `/install/cmd-agent-x86_64.rpm`,
`-aarch64.rpm`). A package exists because a fleet is managed by whatever already manages those machines —
apt, dnf, Ansible's package module — and piping a script to `sh` is not how a hundred machines are handled.
Each needs its binary built first: `./build.sh all`.

A package installs the files and nothing else. Enrolling needs a one-time invitation that only an admin has,
so it stays a separate step:

```bash
apt install https://cmd.example.com/install/cmd-agent-amd64.deb
cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-…
systemctl enable --now cmd-agent.timer
```

Metrics are a step of their own here, and for the same reason: a package manager has no hub to fetch
vmagent from, so the package carries `cmd-vmagent.service` and not the binary it runs. Once the server is
enrolled, one command finishes it:

```bash
/usr/share/cmd-agent/setup-metrics.sh        # --scrape host:port, --queue 2GB, --force
```

It takes vmagent from the hub this server just enrolled with — the one address it is known to reach — makes
the unprivileged account, lets it read the token through the `cmd-agent` group, writes `scrape.yml` and
`/etc/default/cmd-vmagent`, and starts the unit the package already put in place. Until it is run, a
packaged server reports its iron and shows no numbers, which is said in the package's own description and
printed by the installation itself rather than left to be discovered.

Two deliberate differences from `install.sh`: the binary goes to `/usr/bin` (`/usr/local` belongs to what no
package manager owns, and the units in the package point there), and removing the package leaves
`/var/lib/cmd-agent` as it is. The token and the client certificate are this server's identity; dropping
them is a decision somebody makes in CMD by revoking the server, not a side effect of `apt remove`.

For a whole inventory at once, `app/ansible/playbooks/cmd-agent-install.yml` does those three commands on
every host and skips a host that already has a token.

## Capturing a sample

`cmd-agent sample` writes down what a machine, a BMC or an SNMP box is willing to say, into one file. It
exists so that iron CMD has never seen can be supported without the iron in the room: whoever owns it runs
one command and sends the file.

```bash
cmd-agent sample                              # this machine: dmidecode, /sys, lsblk, smartctl per disk
cmd-agent sample redfish://10.0.0.9 root      # a BMC: the service root and the trees under it
cmd-agent sample snmp://10.0.0.2 public       # a switch, a UPS, a PDU: the standard trees and the vendor's
cmd-agent sample --out /tmp/sample.json       # where to write it; the file is never overwritten
```

Three things make the file safe to send and worth reading:

- **Every source is listed, even the ones that said nothing**, with `ok` / `empty` / `missing` / `failed`
  and the reason in the words of the tool itself — not "exit status 1" but
  `/sys/firmware/dmi/tables/smbios_entry_point: Permission denied`. A section that is absent must never
  read as "this device does not have that", or the source matrix fills up with guesses.
- **Identity is masked**: serial numbers, UUIDs, asset tags, MACs, addresses, host names and accounts
  become `<hidden, 10 characters>`. Keys and structure stay, because that is what shows where this vendor
  keeps the field; the length stays because it shows the field was filled in at all. Notes this tool wrote
  itself (`<could not be read: permission denied>`) are not masked — hiding them would hide the one thing
  they say. `--raw` turns masking off for a file nobody will send on, and says so on the way out.
- **It changes nothing and reads nothing twice.** Redfish stops at 48 requests, SNMP at 4000 values, text
  at 256 KB; the file is written 0600 and never over an existing one.

A Windows machine is sampled from a Windows collector (PowerShell reads a remote machine over WinRM); from
Linux, `sample` of a Windows host says so instead of pretending. The source matrix the samples feed is
`platform/sources.md` in the project documents.

## Metrics on Windows — windows_exporter next to vmagent

The same shape as Linux, in the names Windows uses. `install.ps1 -Metrics push` installs two services under
the local system account:

- **windows_exporter** on `127.0.0.1:9182` — what a Windows machine is measured with, the way node_exporter
  measures a Linux one. Loopback only: nothing is opened to the network.
- **vmagent** — scrapes that, and pushes Prometheus remote-write to the hub with this server's own token as
  the bearer. Revoking the server in CMD stops its metrics too, as on Linux.

Neither binary is ours and neither is downloaded by the server being installed: on the CMD host run
`./fetch-windows-metrics.sh`, which puts both into `dist/` with their published checksums checked, and
`install.ps1` takes them from there with everything else.

CMD asks a Windows server for different metric names than a Linux one — `windows_cpu_time_total` rather
than `node_cpu_seconds_total`, disks labelled `volume` rather than `mountpoint`, and no load average at all,
because Windows has none. The choice is made from the OS the agent reports, in `app/src/lib/serverMetrics.ts`.

    .\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-… -Metrics push
    Get-Service cmd-windows-exporter, cmd-vmagent
    .\install.ps1 -Uninstall      # takes both services with it

## Power — switching iron off at a site nobody can reach into

Fans and backups are above. This is the heaviest thing the agent can do, and three separate consents have to
line up before it can:

1. **The machine itself.** `CMD_AGENT_POWER=on` in the settings, which `./install.sh --power` writes. Without
   it the agent never asks the hub whether anything is waiting, so nothing the hub says can reach it. A
   package installed and left alone stays report-only.
2. **The hub.** The invitation this collector enrolled with has to have granted power (Settings → agents, the
   «power» box next to «collector»). Only an unrestricted admin may hand that out.
3. **The call.** The hub hands out a power request only to a call that carried the client certificate as well
   as the token. A copied token is a plausible accident; a copied token with the matching private key is not.

How it runs: CMD writes down what a person asked for and waits. The collector asks every half minute
(`cmd-agent-power.timer`, or the `run` loop), takes at most one request, and carries it out against the BMC
over Redfish — `GracefulShutdown`, `GracefulRestart` or `On`. Then it tells the hub what happened, and that
answer is what the site's page shows.

Two refusals are deliberate and both are reported rather than hidden:

- **A target this collector does not read.** The address has to be a `redfish://` line in its own targets
  file. A hub that has been taken over cannot use a collector as a way to reach addresses nobody pointed it
  at.
- **Anything other than off, restart or on.** No firmware, no boot order, no console.

A request expires five minutes after it was made. A power action that arrives late is worse than one that
never arrives, so an agent that was offline comes back to nothing instead of to a stale instruction.

    ./install.sh --hub https://cmd.example.com --token cmd-enrol-… --power
    cmd-agent power        # one round, by hand, to see it work
    systemctl disable --now cmd-agent-power.timer   # take the permission back

## The web terminal — letting CMD open a shell here

CMD's Terminal page is SSH from the hub to the machine. Three things have to be true for that, and an agent
install does not make any of them true unless asked: an SSH server runs here (a laptop or a desktop usually has
none), the terminal's public key is in an account's `authorized_keys`, and the hub has the machine in its
terminal list with its host keys. `cmd-agent-setup-terminal` (installed with the agent; `setup-terminal.sh`
here) does all three, and asks first:

    ./install.sh --hub … --token … --terminal     # at install time, no question
    cmd-agent-setup-terminal                      # later; explains and asks
    cmd-agent-setup-terminal --user ops           # log in as ops rather than root
    cmd-agent-setup-terminal --address 192.0.2.20 --port 2222   # how the hub reaches this SSH server
    cmd-agent-setup-terminal --from 192.0.2.10  # accept the key only from the hub's address
    cmd-agent-setup-terminal --remove             # take the key out again

What it does, in order:

1. installs and starts `openssh-server` when there is none (apt, dnf, yum or zypper);
2. sends the hub, over the agent's own token (and its client certificate, when it has one), the SSH port, the
   user and the machine's public host keys. The hub adds the machine to the terminal under the server's short
   host name and writes the host keys into `data/ssh/known_hosts`, so even the first connection is checked;
3. puts the key the hub answers with into `authorized_keys` as one line marked `cmd-terminal`, with
   `restrict,pty` — a shell, and no forwarding of ports, agents or X11.

What the hub will not take from an agent: an address and port another terminal machine already has (409), and
host keys for an address already in `known_hosts` — those are kept, and after a legitimate reinstall an admin
removes the old line. Revoking the agent removes its terminal entry; `./install.sh --uninstall` removes the key
line here. The installer asks this question only in a terminal and only while the key is not in root's
`authorized_keys`; the answer it assumes is no, because an SSH server is a door. `--no-terminal` skips it.

The terminal only shows machines when the `terminal` module is on in the hub's `site.json`, and only to an admin
(or an editor, when the owner opened it to editors). Windows and macOS are not covered by the script yet: enable
OpenSSH Server (Windows) or Remote Login (macOS), add the terminal key by hand and the machine on the Terminal page.

## Not here yet

- **A disk with no serial anywhere** is reported with its WWN in the serial field, because the registry tracks
  a disk by whatever identifies it. If such a disk is also seen by another source under a real serial, it can
  appear twice until the hub matches disks by serial *or* WWN.
- **Platform adapters for libvirt and Docker.** Proxmox is there: its installer makes a token the hub reads
  through the tunnel (`platform.go`).
- **IPMI and vCenter in the collector mode.** The collector reads Redfish BMCs and SNMP devices today
  (`collect.go`, `snmp.go`).
- **Telemetry from a collected box** (a UPS's battery, a PDU's amps). Identity is reported; the numbers
  still travel the exporter road.

## Build

    ./build.sh                  # linux/amd64 into dist/, with a .sha256 beside it
    ./build.sh arm64            # linux/arm64
    ./build.sh arm64 darwin     # macOS on Apple Silicon
    ./build.sh amd64 windows    # windows/amd64, as cmd-agent-<version>-windows-amd64.exe
    ./build.sh all              # all three

Go is used if it is installed, otherwise the build runs in the `golang` container, as the app's build does.
`CGO_ENABLED=0`, so the result depends on no library on the host — and the Windows binary is built on the
CMD host too, so the machine being installed needs no compiler of its own.

The platform split is in the file names: `inventory_linux.go` / `inventory_windows.go`,
`osrelease_linux.go` / `osrelease_windows.go`, `paths_linux.go` / `paths_windows.go`. Everything else —
the snapshot's shape, the client, the spool, enrolment — is shared, so a change to how the agent talks to
the hub cannot drift between the two platforms.
