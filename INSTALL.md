# Installing Command Center on a new site

CMD is one place to see your machines: hardware, servers, containers and VMs, network and monitoring. It measures nothing itself —
the servers report themselves through the agent, and anything else CMD can read is a **source**: the Proxmox API, Prometheus, Loki.
None of them is required. The more sources a site has, the more blocks the dashboard shows; whatever is missing is switched off in
`site.json` and its block is simply hidden.

CMD itself runs anywhere Docker runs — Linux, Windows or macOS. The features that reach into the host it runs on (power and firewall
commands, the backup timer on the hypervisor) are Linux-only and stay hidden elsewhere.

> Looking for one system rather than all of them? [docs/install/](docs/install/) has a page per machine —
> the hub on Linux, Proxmox, Windows, macOS or a cloud image, and the agent on Linux, Windows and macOS —
> each a walk-through from an empty machine to a server that reports. This file stays the reference: every
> flag, every variable, every corner.

## Prerequisites

| What | Why | Required |
|---|---|---|
| A machine or container with Docker and `docker compose` v2, `python3`, `openssl`, `ssh-keygen` | CMD runs here (seven containers) | **yes — and this is the only must**; `./install.sh` offers to install whatever of it is missing, and the one-command install below installs it. Without Docker: `./install.sh --native` installs the same CMD as systemd services (see below). On a Proxmox node: a container of CMD's own (see "Proxmox VE") |
| Your servers running the agent (`agent/`) | what each server is, kept current by itself, and its metrics | no, but this is what CMD is for |
| Proxmox VE and an API token with the `PVEAuditor` role | list of containers and VMs, node state, PVE backups | only for a Proxmox site |
| Prometheus with `node_exporter` (and `pve-exporter` on a Proxmox site) | the charts and cards as they are drawn today | no — without it they stay empty |
| A second Proxmox token with `VM.PowerMgmt` | start / stop buttons for containers and VMs | no |
| Loki, Alertmanager, Grafana | gateway logs, alerts, "details" links | no |

On a machine that has none of this yet, `./install.sh` names everything that is missing, works out the
package names for that distribution itself and shows the one command that would install them before asking
whether to run it. It installs nothing on its own: for automation, `CMD_INSTALL_DEPS=1` is that permission
given in advance. On distributions where compose v2 is only a `docker-compose` binary and not a `docker
compose` plugin (Debian is one), it offers to link it into Docker's plugin folder, because everything in
CMD and in these docs is written as `docker compose`.

Installing with no source at all is a supported choice, not a half-install: answer `none` to the first question, and add
sources later — filling them into `.env` and restarting is enough, `./install.sh --check` says what is seen.

## Installation

```bash
git clone https://github.com/<owner>/<repository>.git command-center && cd command-center
./install.sh
```

You do not install the application's dependencies by hand: they are installed inside the Docker image at build time (`npm ci`).
The host itself only needs Docker, `python3`, `openssl` and `ssh-keygen`.

**Run it as yourself, not through `sudo`.** The files then belong to you and `docker compose` keeps working without
root. `sudo` is asked for one thing only: three folders (`data/ssh`, `data/templates` and the three key folders) must
belong to uid 1001 — the unprivileged user inside the containers — and only root can hand them over. So the machine
needs two things besides Docker:

```bash
sudo usermod -aG docker "$USER"   # then log in again: docker without sudo
sudo -v                           # sudo rights, used for that one chown
```

If you do run the whole wizard with `sudo`, everything will work, but `.env` and the project then belong to root — so
every later `docker compose` command needs `sudo` too.

### One command, on a machine that has nothing

```bash
curl -fsSL https://raw.githubusercontent.com/Newqida/CMD/main/scripts/bootstrap.sh | bash
```

That is the whole install on a new machine. The script works out what the machine is, installs what is
missing, fetches the latest release and hands over to `install.sh` — the same installer, the same
questions, the same result. It is the first mile, not a second way to install CMD.

What it decides by itself:

| It finds | It does |
|---|---|
| Docker working | the containers road — the ordinary install |
| no Docker, an ordinary Linux | installs Docker with the rest |
| an LXC container without Docker | the services road (`--native`): Docker inside a container would need `nesting=1` set on the host |
| a Proxmox node | makes a container of CMD's own — see below; `CMD_ON_HOST=1` installs on the host instead, without Docker |
| macOS | says which Docker to install (Docker Desktop or Colima) and stops — it will not install one for you |

Anything can be decided for it beforehand: `CMD_REF=dev` installs a branch or tag instead of the latest
release, `CMD_NATIVE=1` takes the services road anywhere, `CMD_INSTALL_DEPS=0` forbids installing
packages, and every answer `install.sh` takes (`ADMIN_USERNAME`, `CMD_PORT`, `CMD_SOURCE` …) can be given
in advance — see "Install without questions". `CMD_REPO=owner/name` installs from a fork.

Piped into `bash` the script's own stdin is the download, so it takes the terminal back from `/dev/tty`
to ask its questions; where there is no terminal at all — a CI job, cloud-init — it installs on the
defaults and says so. Run from inside a clone it installs **that** clone, and downloads nothing.

### A private link to agents (WireGuard)

An agent already reaches CMD over HTTPS with a client certificate, and CMD never reaches into the agent's
network. The tunnel adds one thing to that: the agents' listener no longer has to be open to the world.

It is off unless you ask for it. A fresh `./install.sh` asks (`CMD_VPN=yes` in automation) and does all of
it — `wireguard-tools`, the keys, `CMD_VPN_ENDPOINT`, the container. On a site that is already installed,
two steps turn it on:

```bash
scripts/vpn.sh init                      # the hub's key pair, once. It prints the endpoint to use next
# put that endpoint in .env as CMD_VPN_ENDPOINT, then:
docker compose --profile vpn up -d
```

From then on **every server enrolling gets its place in the tunnel in the same answer as its certificate**
— the hub generates the key pair, keeps only the public half, the agent writes `cmd0.conf`, and
`agent/install.sh` installs `wireguard-tools` there and brings `cmd0` up (`--no-vpn` keeps a server out).
Nothing is typed on either side.

Inside the tunnel CMD is `10.77.0.1` and each agent gets its own address from `10.77.0.0/24`
(`CMD_VPN_NET` moves the range). The range is split so the two hands never collide: CMD issues `.2`
upwards as servers enrol, and `scripts/vpn.sh peer add` starts at `.200`. Once the servers you care about are in, point the agents at
`https://10.77.0.1:48100` with `CMD_AGENT_URL` and close `CMD_AGENT_PORT` on the firewall.

```bash
scripts/vpn.sh peer list                 # who may come in, and which were issued at enrolment
scripts/vpn.sh show                      # what the running tunnel says
scripts/vpn.sh peer add laptop-01        # a peer for something that is not an agent; printed ONCE
scripts/vpn.sh peer remove laptop-01     # revoke one of those
```

What the tunnel does and does not do:

- **Each peer is allowed exactly its own address.** Forwarding stays off inside the container, so an agent
  reaches CMD and nothing else, and two agents cannot reach each other.
- **A peer's private key is never written down.** It is generated for one answer, handed to the agent, and
  forgotten; the database keeps the public half and the address. Losing it is like losing the agent's
  token — enrol that server again, which replaces the peer.
- **The hub's own private key is not reachable from the application.** The container that runs CMD sees the
  public key read-only and writes one file, the peer list; the private key is in a folder it has no mount
  for.
- **Revoking an agent closes its tunnel too.** One act in Settings, not two: the peer goes out of the list
  and the running tunnel notices within fifteen seconds.
- **Nothing of CMD runs in the tunnel container** — WireGuard and the tools to bring it up, nothing else.

Three files make up the configuration, and knowing which is whose saves an argument with the tunnel:
`wg0.base.conf` is CMD's own end, `manual.conf` holds peers added by hand, and `peers/peers.conf` is
written by CMD itself from the database. Editing that last one by hand is pointless — it is rewritten
whenever a server enrols or is revoked.

In an LXC container (a Proxmox CT, for instance) WireGuard needs the tunnel device, which such a container
does not have by default. Add to the container's configuration on the host and restart it:

```
lxc.cgroup2.devices.allow: c 10:200 rwm
lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file
```

Without it the container says exactly this and stops, rather than failing in a way nobody can read.

### The machine CMD runs on

It is a server like any other, and it is the one machine whose address is never in doubt — so a fresh
install enrols it into its own CMD at the end, without anyone making an invitation by hand. It appears in
Settings → Agents and on the servers page like every other machine — with its metrics, because the agent
installs `node_exporter` as well when nothing answers on `127.0.0.1:9100`
(`agent/install-node-exporter.sh`: the distribution's package where there is one, otherwise the upstream
release pinned and checked; `--no-node-exporter` declines it, and a machine that already has an exporter
is left alone). On a physical server it also installs `ipmi_exporter` and `smartctl_exporter`
(`agent/install-hw-exporters.sh`, loopback 9290 and 9633) so that fans, temperatures, watts and the disks'
SMART reach Infrastructure; `--no-hw-exporters` declines them.

```bash
CMD_SELF_AGENT=0 ./install.sh            # do not; the install is otherwise unchanged
CMD_SELF_METRICS=none ./install.sh       # enrol it, but inventory only
scripts/enrol-self.sh                    # do it later, or again, from the installation folder
```

It also makes what it needs. `agent/dist/` is build output — not in the repository, not copied into the
installation — so a fresh install has no agent binary anywhere, and the step builds the one for this
machine's architecture itself (`agent/build.sh`, in a container: Go is not needed on the host) and takes
`vmagent` out of the image CMD already pulls. That is why the first install pauses for a minute or two
here and fetches a Go image once; later installs on the same machine skip both. A vmagent that cannot be
fetched does not stop the enrolment — the server goes in and reports its inventory, only without metrics.

Installing the agent is the one part that needs root, because it writes a systemd unit: the script raises
it for that command alone, so an install run by an ordinary user is asked for a password there and
nowhere else.

Nothing about it is privileged: it signs in as the admin from `.env`, makes an ordinary one-use
invitation that is valid for an hour, and hands it to `agent/install.sh`. The hub cannot tell this agent
from any other, and revoking it in Settings closes it the same way. When `ADMIN_PASSWORD` has been
deleted from `.env` — which it should be, after the first sign-in — the script says so and stops, and the
usual invitation from Settings is the way in.

### Where CMD lives on disk

Wherever you clone or unpack it, `install.sh` puts the installation in one standard place and carries on
from inside it:

| System | Path |
|---|---|
| Linux, macOS | `/opt/command-center` |
| Windows (when the hub runs there) | `%ProgramFiles%\Command Center` |

The folder you ran it from stays as it is — it is the source, not the installation. The build output and
anything that makes a folder a particular site (`.env`, `site.json`, `inventory.json`, the generated keys,
`data/`) are not copied: they are written fresh in the new place from the answers this run was given.

```bash
./install.sh                 # installs into /opt/command-center
CMD_HOME=/srv/cmd ./install.sh   # somewhere else, absolute path
./install.sh --here          # do not move: development, or a second CMD beside the first
```

An installation that is already there is never written over: if the target has an `.env`, the installer
stops and says where to run it from instead. That `.env` holds the secrets the database volume was created
with, and a fresh one would lock the site out of its own data.

The agent follows the same idea on its own scale: `/opt/cmd-agent` on Linux, `%ProgramFiles%\cmd-agent`
on Windows.

### Updating a CMD that is already running

```bash
cd command-center && git pull       # the clone, not the installation
./install.sh --update               # code copied over, images rebuilt, the site restarted
```

Run it from the clone, the same folder the install was made from. Without `--update` it says what the
update would do and asks; with it, it goes ahead — that is the form for a script. A run with no terminal
to ask at stops rather than guesses.

Code files the new version no longer has are removed from the installation, and the run names them.

**The site is not touched.** `.env`, `site.json`, `inventory.json`, the generated keys, `data/` and the
database and metric volumes are excluded from the copy, so the update cannot reach them: the same
exclusions that keep an installation's secrets out of a new one. The database and the metric store are
not even restarted — only the containers built from the code are. A machine that is already enrolled is
left enrolled: no second invitation, and the agent keeps the token it has.

What an update does not do is remove a file that the new version no longer ships. The copy writes over
what is there; it does not delete. That matters for a file something still reads — a stale script in
`deploy/`, say — and not at all for the application, which is built from `app/src` every time.

To go back to an older version, check it out in the clone and run the same command: nothing in the
installation remembers which version it came from.

### Starting over

An install that broke off half way is worth retrying from zero rather than from what the failed run left:
a container that is up with an old `.env`, a database volume whose password no longer matches, a
`/opt/command-center` with half the files in it. `scripts/reset.sh` puts the machine back to before the
installation — run it from the clone, not from the installation it removes:

```bash
scripts/reset.sh --dry-run        # say what it would remove, touch nothing
scripts/reset.sh                  # containers, volumes, native services, /opt/command-center, the agent
scripts/reset.sh --docker         # and Docker itself: its packages, /var/lib/docker, /var/lib/containerd
scripts/reset.sh --node-exporter  # and the metrics exporter the agent installed
./install.sh                      # install again, on a machine that is as it was
```

The agent goes with it: this machine is enrolled into its own CMD, so it carries one like any other
server, and a CMD removed from under a running agent leaves a service reporting into nothing. That part
is `agent/cleanup.sh`, the same script used on the other servers — one teardown, wherever the agent runs.

**It removes what CMD added, and names what it did not.** That line matters most on somebody else's
server, where a cleanup that reaches too far is a second outage caused by the first:

- The metrics exporter goes **only if CMD installed it**. The agent's installer writes that down when it
  does, and writes nothing when it found one already answering on `127.0.0.1:9100` and left it alone —
  so a client's own monitoring survives the teardown. `--node-exporter` takes it anyway, for a test
  machine where you want the next run to install it from scratch.
- Docker stays unless `--docker` is given, and that flag **refuses** on a machine that has containers or
  volumes of its own, naming them: it removes `/var/lib/docker`, which is every container and image
  there, not only CMD's.
- A native install's PostgreSQL database and its `cmd` account stay, with the commands to drop them
  printed instead — that server's PostgreSQL may be serving something else.

It lists everything it found before it does anything and asks once (`--yes` answers in advance, for
automation). It **deletes the site**: `.env`, `site.json`, `inventory.json`, the generated keys and the
database volume all go, with nothing to recover afterwards — on a machine that is in use, copy
`/opt/command-center` somewhere first. A native install's PostgreSQL database and its `cmd` account are
left in place, and the script says how to drop them: that machine's PostgreSQL may be serving something
else.

`--docker` keeps the `docker` group, so accounts that were added to it stay in it for the next install.
It is meant for a test machine and says so: on anything else, run the teardown without it.

### The ports CMD uses

Every port CMD opens itself is in **48000–48999**, grouped by what it is for, so that a firewall rule, a
port-forward or a question on the phone can name a range and be right:

| Range | What lives there | Today |
|---|---|---|
| 48000–48099 | what a person opens | `48443`* the web interface over HTTPS (`CMD_HTTPS_PORT`); `48000` the plain port: servers join there, people are sent on to HTTPS (`CMD_PORT`) |
| 48100–48199 | agents | `48100` the agents' own listener, client certificates only (`CMD_AGENT_PORT`) |
| 48200–48299 | metrics | reserved; VictoriaMetrics is not published outside the compose network today |
| 48300–48399 | the inner services | reserved; the terminal and the runner are not published today |
| 48400–48499 | the private link to agents | `48400/udp` reserved for WireGuard |
| 48500–48999 | free | — |

\* 48443 is the one exception to the grouping: a port ending in 443 is read as HTTPS by everybody.

Two things worth knowing. The range sits inside the one Linux uses for outgoing connections
(32768–60999), so `install.sh` reserves it in `/etc/sysctl.d/90-cmd-ports.conf`; without that, a port can
be busy when CMD starts, for no reason anyone would guess. And the **standard applies to CMD's own
ports, not to other people's**: `node_exporter` stays on 9100, `ipmi_exporter` on 9290, `smartctl_exporter` on 9633, `windows_exporter` on 9182, vmagent on
8429, Proxmox on 8006. Renumbering those would break every installation that already follows the
convention everyone else uses.

An installation made before this standard keeps its ports: `install.sh` never rewrites an existing `.env`.
To move an existing CMD onto the standard, change `CMD_PORT` and `CMD_AGENT_PORT` there, fix
`NEXTAUTH_URL` to match, and `docker compose up -d`. Agents that already know the old address keep using
it until they are told the new one.

### CMD without Docker

Docker is not a requirement of CMD's, only the simplest way to get seven pieces running at once. A machine
that has no Docker and is not getting any — a company policy, an LXC container, a host where it is simply
not wanted — installs the same CMD as systemd services:

```bash
sudo ./install.sh --native
```

Everything up to the last step is identical: the same questions, the same `.env`, the same keys and
certificate authority. Only the last step differs — instead of building images it installs PostgreSQL and
nginx from the distribution, fetches a pinned Node and VictoriaMetrics, builds the application, and writes
four units:

| Service | What it is | Listens on |
|---|---|---|
| `cmd-app` | the application | 127.0.0.1:3000 |
| `cmd-terminal` | the SSH terminal and log stream behind `/ws/` | 127.0.0.1:3001 |
| `cmd-runner` | admin scripts and Ansible | 127.0.0.1:3002 |
| `cmd-victoria` | the store for metrics agents push | 127.0.0.1:8428 |

The machine's own nginx serves the site — CMD adds `conf.d/cmd.conf`, generated from the very
configuration the container version uses, and touches nothing else, so a machine that already serves
something else keeps serving it. PostgreSQL is the distribution's, with a role and a database of CMD's own;
an existing one is never reset.

```bash
sudo systemctl status cmd-app          # is it up
journalctl -u cmd-app -f               # what it says
sudo ./install.sh --native             # again, after a git pull: rebuilds and restarts
```

Three things are worth knowing before choosing this road:

- **Node and VictoriaMetrics come from their authors, pinned.** The version and its SHA-256 are in
  `scripts/native/runtime.sh`, and a download that does not match the hash is refused. No repository is
  added to the machine: what the rest of the system installs software from does not change.
- **The services run as `cmd`**, a system account with no shell, created by the installer
  (`CMD_SERVICE_USER` renames it). Each unit gets a sandbox in place of what the container gave: no new
  privileges, no capabilities, a read-only system with the install's own folders named as exceptions.
  The runner is the exception to the shared account: it runs as `cmd-runner` (`<CMD_SERVICE_USER>-runner`),
  sees none of `cmd`'s files or processes, keeps its home in `/var/lib/cmd-runner`, and gets the SSH key
  through systemd — scripts find it as `$CMD_SSH_KEY`.
- **An update is the same command.** Pull in the clone and run `./install.sh --update --native`: the
  build is redone, the units rewritten, the services restarted. The database, the keys and `.env` are
  left as they are. (The installation itself has no `.git` to pull into — what is installed is what
  runs, not what it was developed in — so the pull happens in the clone and the code is copied over.)

#### What a native install does not have

Two of the seven containers were about Docker itself, so there is nothing to replace:

- **`cc-docker-proxy`** existed to give the terminal read-only access to the Docker API. Gone.
- **Container log streaming** on the Logs page reads that API. Natively the page lists the four services
  and `nginx` and `postgresql` instead, and streams their journal — the same window, a different source.
  It needs the `cmd` account in the `systemd-journal` group, which the installer arranges.

Everything else — agents, metrics, the terminal, Ansible, backups, the registry, the private link — works
exactly as it does in containers. The agents cannot tell the difference: they talk to nginx either way.

### Proxmox VE

Proxmox does not support Docker on the host: a container engine there shares the kernel with the guests,
and a broken Docker is then a broken hypervisor. So on Proxmox CMD goes into a container of its own, and
one script on the node does all of it:

```bash
curl -fsSL https://raw.githubusercontent.com/Newqida/CMD/main/scripts/bootstrap.sh | bash
# or, from a clone on the node:  bash scripts/proxmox/create-ct.sh
```

It makes a Debian 13 LXC container, installs CMD inside it and prints the address, the login and the
password. Run interactively it shows the settings it chose and asks once whether to use them; every one of
them can also be given beforehand, and then it asks nothing:

| Variable | What | Default |
|---|---|---|
| `CMD_CT_ID` | VMID | the next free one |
| `CMD_CT_HOSTNAME` | the container's name | `cmd` |
| `CMD_CT_CORES` / `CMD_CT_MEMORY` | cores, memory in MB | `2` / `4096` — the application is built inside |
| `CMD_CT_DISK` | disk, GB | `24` with Docker, `20` without |
| `CMD_CT_STORAGE` | storage for the disk | `local-lvm`, or the first that takes a container disk |
| `CMD_CT_BRIDGE` / `CMD_CT_IP` | network | `vmbr0` / `dhcp` (or `10.0.0.50/24,gw=10.0.0.1`) |
| `CMD_NATIVE=1` | systemd services inside instead of Docker | Docker |
| `CMD_PVE_TOKEN=0` | do not create a token for reading this Proxmox | it creates one |

Three things it does that are worth knowing about:

- **The token.** Standing on the node as root, the read-only token CMD reads Proxmox with is two commands
  rather than a trip through the web UI, so it offers to create it: `cmd@pve!cmd`, role `PVEAuditor`,
  read-only on `/`. Take it away again with `pveum user token remove cmd@pve cmd`. The same script can be
  run on its own — `bash scripts/proxmox/token.sh` — on a node whose CMD lives elsewhere.
- **The certificate.** The cluster's own CA (`/etc/pve/pve-root-ca.pem`) travels into the container, so the
  API certificate is verified instead of trusted blindly. That needs the node to be reachable *by name*
  from inside the container, because the certificate carries its name and not its address; where no name
  resolves, CMD is given the address and the certificate stays unverified, and the script says so.
- **`/dev/net/tun`.** The two lines the WireGuard tunnel needs are added to the container's configuration
  while it is being made, so turning the tunnel on later is a decision inside CMD and not a trip back to
  the host.

Nesting (`nesting=1,keyctl=1`) is set only on the Docker road — a container that does not need a privilege
is not given one.

**On the host itself**, where Docker is unwelcome, the services road is the one that fits:
`./install.sh --native`. On a Proxmox node `./install.sh` without `--native` says all of this and asks
before going on. Installed on the node, the install takes the node's own address, its name and the token
from the machine it is standing on, so the Proxmox questions answer themselves.

**In an LXC container of your own**, made by hand: `nesting=1` for the Docker road (the `keyctl=1` feature
as well), or nothing at all for `--native`. The VPN needs `/dev/net/tun` passed through either way.

### Install without questions

For CI and for rolling CMD out to many machines: set `CMD_NONINTERACTIVE=1` and give the answers as
environment variables. Anything you leave out takes the default the installer would have offered.

```bash
sudo env CMD_NONINTERACTIVE=1 CMD_SOURCE=none CMD_PORT=48000 \
         ADMIN_USERNAME=admin ADMIN_PASSWORD='…' bash install.sh
```

| Variable | What it answers | Default |
|---|---|---|
| `CMD_SOURCE` | `proxmox` or `none` (servers report through the agent) | `none` |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | the first admin account; an empty password is generated and printed | `admin` / generated |
| `CMD_PORT` | the port CMD listens on | `48000` |
| `NEXTAUTH_URL` | the address people open CMD at | this machine's IP and port |
| `PROXMOX_HOST`, `PROXMOX_PORT`, `PROXMOX_NODE`, `PROXMOX_TOKEN_ID`, `PROXMOX_TOKEN_SECRET` | the platform to read, with `CMD_SOURCE=proxmox` | — |
| `PROXMOX_POWER_TOKEN_ID`, `PROXMOX_POWER_TOKEN_SECRET` | a second token, if CMD may start and stop guests | — |
| `CMD_VPN` / `CMD_VPN_ENDPOINT` | `yes` for the private link to agents (WireGuard), and the address agents dial for it; `yes` also allows installing `wireguard-tools` | `no` / — |

`sudo -E` does not work for this on every system: the sudo on GitHub runners (sudo-rs) ignores `-E` and the
answers never arrive. Pass them with `sudo env VAR=… bash install.sh`, as above.

### Windows and macOS

CMD itself is seven Linux containers. On Windows they run in Docker Engine inside a Debian on **WSL2**, which
`install.ps1` sets up (below) — Docker Desktop is not needed. On macOS they run under Docker Desktop or Colima. The
host-level features (power, firewall, the backup timer on the hypervisor) stay hidden there — everything else is the same.

On macOS the installer answers `http://localhost:48000` to the browser-address question by itself: Docker
publishes the port there, and the Mac's own address changes every time it joins another network. It also
knows Homebrew, so a missing `python3` or `openssl` is offered the same way as on Linux — with one
exception it says out loud, because Homebrew cannot install it: the Docker engine itself. That is Docker
Desktop or Colima (`brew install colima docker docker-compose && colima start --cpu 2 --memory 4`).

**A Mac as a server, rather than as the hub**, needs none of this: the agent installs on macOS with the
same one command, and the Mac then appears in CMD like any other server — `agent/README.md`, "macOS".

**A hub on macOS without Docker** — launchd services in place of the containers — is not here yet. The
services road is Linux and systemd today (see above); on a Mac, CMD runs in Docker.

On Windows there is one command too, and it is PowerShell's. In an **elevated** PowerShell:

```powershell
.\install.ps1
```

It sets up what CMD needs and then gets out of the way: WSL2, a Debian inside it, systemd inside that
Debian (one line in `/etc/wsl.conf` — Docker Engine is a service and a service needs an init), and then
the same `scripts/bootstrap.sh` as everywhere else, which installs Docker and CMD. At the end it prints
the address, the login and the password. `-Distro`, `-Port` and `-Ref` decide the few things it chooses;
`-OpenToNetwork` also makes CMD reachable from other machines.

**Docker Desktop is neither required nor installed.** It is not supported on Windows Server at all, which
is why this road does not depend on it; where it is already running with WSL integration, the installer
finds that Docker and uses it. This is also what makes Windows Server 2022 and 2025 ordinary cases rather
than exceptions.

Three things worth knowing, whichever way you install:

- **Everything lives inside WSL, in the Linux filesystem.** On `/mnt/c` Docker cannot give the folders to
  uid 1001 (Windows has no such owner), and a repository cloned by Git for Windows gets CRLF line
  endings, which `bash` does not run. The installer keeps clear of `/mnt/c` for both reasons.
- **The address is `http://localhost:48000`.** WSL2 forwards it from Windows; the Linux address inside
  changes at every boot, which is why it is not the one to write down.
- **Reaching it from the rest of the network** needs a portproxy rule on the Windows side, because that
  Linux address is private to this machine. `-OpenToNetwork` adds it and the firewall rule, prints both,
  and says how to take them away again — and that it has to be redone after a restart.

By hand, inside the WSL distribution, is still a supported road and the one to fall back on when
something above goes wrong:

```bash
sudo apt update && sudo apt install -y git python3 openssl openssh-client
cd ~                                  # the Linux home, NOT /mnt/c
git clone https://github.com/<owner>/<repository>.git command-center && cd command-center
./install.sh
```

What the wizard does:
1. checks the environment;
2. asks what CMD should read on this site — `proxmox` or `none` — then the admin login and the port, and the Proxmox
   address and tokens only if you said `proxmox`; writes `.env` (generates the secrets, file mode 600). The answer is kept
   as `CMD_SOURCE`;
3. creates the data folders and three SSH keys;
4. asks for the Prometheus address (optional) and runs auto-discovery `scripts/discover.py`: from whatever sources exist it detects
   the server and its template by model, network ports, the shelf, switches and which modules to enable — and drafts `site.json`;
5. on a Proxmox site, takes the topology into `inventory.json` (`scripts/audit.sh`); without a platform the file starts empty and
   fills up as the agents report;
6. checks the site (`scripts/check-site.py`);
7. builds and starts the containers.

Running it again is safe: existing `.env`, `site.json` and keys are not overwritten.
Prepare the files only: `./install.sh --no-start`. Check only: `./install.sh --check`.

### The installer as a container

For a machine that has Docker and nothing else — no clone, no `python3`, no `openssl`, nothing to install
first:

```bash
docker build -t cmd-installer -f deploy/installer/Dockerfile .     # on a machine that has the tree
docker run --rm -it --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /opt/command-center:/opt/command-center \
  cmd-installer
```

It is `install.sh` in an image, and that is the whole idea: the tree is baked in, copied into the mounted
folder on the first run, and the install carries on from there exactly as it would from a clone. The same
questions, the same `.env`, the same site files, the same containers.

Three things about the way it is run, each of which is load-bearing:

- **The socket** is how it starts the seven containers. It drives the machine's own Docker and runs no
  Docker of its own.
- **The folder is mounted at the same path inside as outside.** Compose paths are resolved by the daemon
  on the host, so a bind mount written as `/opt/command-center` has to mean that on the host too. Mounted
  anywhere else, the install would come out pointing at a folder nobody has.
- **`--network host`** is not decoration: the installer asks the machine for its own address to offer as
  the one people open CMD at, and at the end it enrols the machine into its own CMD over `127.0.0.1`. In a
  network of its own, both of those would be about the container.

Without questions, and from published images rather than building them on a small machine:

```bash
docker run --rm --network host \
  -v /var/run/docker.sock:/var/run/docker.sock -v /opt/command-center:/opt/command-center \
  -e CMD_NONINTERACTIVE=1 -e CMD_SOURCE=none -e CMD_PORT=48000 \
  -e CMD_IMAGE_PREFIX=ghcr.io/<owner>/<repository> -e CMD_IMAGE_TAG=latest \
  cmd-installer
```

The image carries no site of its own: no `.env`, no keys, no `site.json` — those are written into the
mounted folder, from the answers this run was given. CI builds the image and has it prepare a site on
every change, and checks exactly that.

### A virtual machine (VMware, KVM / libvirt, Hyper-V, a cloud)

Inside a guest, CMD is an ordinary Linux install — there is no hypervisor-specific anything, and the one
command is the whole of it. What a virtual machine adds is that a hypervisor can do the install for you,
through cloud-init, from the distribution's own cloud image: `deploy/cloud-init/cmd.yaml` is that user
data, and it carries no second installer — it fetches `scripts/bootstrap.sh` and runs it.

```bash
# libvirt / KVM, from a Debian cloud image
virt-install --name cmd --memory 4096 --vcpus 2 --os-variant debian13 \
  --disk size=24,backing_store=/var/lib/libvirt/images/debian-13-genericcloud-amd64.qcow2 \
  --cloud-init user-data=deploy/cloud-init/cmd.yaml --import --noautoconsole
```

```bash
# Proxmox VE, as a VM rather than a container (the container road is scripts/proxmox/create-ct.sh)
cp deploy/cloud-init/cmd.yaml /var/lib/vz/snippets/cmd.yaml
qm set <vmid> --cicustom "user=local:snippets/cmd.yaml"
```

On VMware (vSphere 7+ with a cloud image), OpenStack or any cloud, the same file goes in as the instance's
user data. The machine comes up with CMD installed, `/etc/motd` saying where it is, and the install's own
log in `/var/log/cmd-install.log`. The generated admin password is read once with
`sudo sed -n 's/^ADMIN_PASSWORD=//p' /opt/command-center/.env`; putting a password into user data instead
is possible and is written in the file, with the reason not to.

Four cores and 4 GB are comfortable; 2 GB is enough to run but not to build the application. The disk
wants 24 GB with Docker.

**A ready-made image with CMD inside it** — an OVA or a qcow2 to download — is not here. Cloud-init on a
distribution's own image does the same job without anyone having to build, host and trust a multi-gigabyte
artefact, and it stays current by construction, because it installs the latest release at first boot.

## Site files

| File | Contents | Written by |
|---|---|---|
| `.env` | secrets and the Proxmox address | `install.sh`, then by hand |
| `site.json` | site description: modules, devices, gateway, sites, ports | by hand from `site.example.json`, or the web editor |
| `inventory.json` | containers, VMs and networks from Proxmox | `scripts/audit.sh` (re-run after adding containers or VMs) |
| `docker-compose.override.yml` | mounts these files and your own folders for the Docs section | `install.sh`, then by hand |

Changes to `site.json` and `inventory.json` are picked up within 30 seconds without a restart. After editing `.env` run `docker compose up -d`.

### A second site with its own Proxmox

A site other than the one CMD was installed for can have a Proxmox of its own: at the foot of the site's page
(**Name and other sites**), add a `proxmox` connection with the API address and a token (`user@pve!cmd` in the user field, the secret in the
token field, both sealed in the database). The site's page then lists the machines of that platform —
which node they are on, running or stopped, how much memory they hold.

Two things are deliberately true here:

- **It is read-only.** Starting or stopping a machine at another site needs a token with power there, a
  confirmation that names the site, and an audit trail that cannot be mistaken for the local one. That is its
  own piece of work; half of it would be worse than none.
- **The installation's own platform still comes from `.env`.** The dashboard you already had, its power
  buttons and the collectors behind them are that path, and rebuilding it per site would risk the platform
  that works for the sake of the ones that do not. A PVEAuditor token is enough for the second site.

### site.json describes ONE site

A file on the hub's disk can only ever describe one site: `site.json` and `inventory.json` are the site CMD
was installed for — the default one. Every other site is described in the database instead: its name and
notes at the foot of its page, where its data comes from in that site's connections, and its iron in the
registry (Inventory), which is per site already.

That is the whole rule, and it is deliberate: a per-site file would have to live on the hub for machines the
hub cannot see, be edited by someone with shell access rather than by an admin in CMD, and would have no way
to say who may read it. Rows in the database have all three.

Moving the first site over is one button: at the foot of the default site's page, its connections have
**from files**, which takes the Prometheus, Loki and Alertmanager addresses the installation already has and
stores them as that site's connections. It adds nothing that is already there, so pressing it twice changes
nothing, and the files keep working either way — a connection simply wins over them (see "Several sites in
one CMD"). The devices of `site.json` go into the registry through its own import, which has existed since
the registry did.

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

## Modules

`site.json → modules` says which parts of CMD a site uses, and **Settings → Modules** shows the current state.
A module that is off is not a hidden button: its pages answer 404 and its collectors do not run.

Watching is on by default (`ipmi`, `smart`, `enclosure`, `switch`, `flows`, `gateway`, `probes`, `cloudflare`,
`zerotier`). Everything that acts on a machine or shows somebody else's secrets stays off until a site asks for
it: **`scripts`, `terminal`, `firewall`, `security`**.

## Metric collectors (`deploy/`)

Installed on the target machine as root; they write a file for `node_exporter`
(which must run with `--collector.textfile.directory=/var/lib/node_exporter/textfile` — the exporter the
agent installs does, so on a machine with the agent there is nothing to arrange).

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
| `terminal-keys` | `authorized_keys` of the machines you add on the Terminal page (also used by Ansible in cc-runner). On a server with the agent, `cmd-agent-setup-terminal` does it, installs an SSH server if needed and adds the machine to the list (`agent/README.md`) | the Terminal tab (admin only), Ansible | `from="CMD address"`; the agent's script writes `restrict,pty` |
| `host-shutdown-key` | root on the Proxmox server | host shutdown, fan speed | `command="/usr/local/bin/cc-host-cmd"` — script in `deploy/host/` |
| `firewall-key` | root on the gateway | the Firewall tab | `command="/usr/local/bin/cc-firewall-cmd"` — script in `deploy/host/` |

Both scripts read their settings from `/etc/default/<script name>` (`KEY=value`, see the header of each script) and refuse
what is not configured:

- `cc-host-cmd` — `FAN_DRIVER=dell` enables fan control (Dell PowerEdge iDRAC, through the local BMC; other vendors: add a
  driver function in the script), `POWER_CONTROL=yes` lets an admin power the host off or restart it from CMD (both go
  through systemd, so guests and services are stopped properly). Fan buttons appear on the Dashboard only when the server
  has "Fan control from CMD" ticked on the Setup page.
- `cc-firewall-cmd` — `SCRIPTS="…"` lists your firewall files shown on the Firewall tab (default `/etc/iptables/rules.v4
  /etc/nftables.conf`), `BANLIST=` is the ban list file your boot-time firewall should load.

### Host keys and the Proxmox certificate

- **SSH host keys.** cc-app, cc-terminal and cc-runner share `data/ssh/known_hosts`. A machine's host key is remembered on
  the first connection and checked on every later one; if it changes (reinstall, or someone else on that address), the
  connection is refused and the logs say so. After a legitimate reinstall delete that machine's line from the file.
- **Proxmox certificate.** Proxmox signs its API certificate with its own cluster CA. Copy it to CMD so the connection is
  verified (otherwise it is not, and cc-app logs a warning at start):

  ```bash
  scp root@<proxmox>:/etc/pve/pve-root-ca.pem data/pve/pve-root-ca.pem
  echo PROXMOX_CA_FILE=/pve/pve-root-ca.pem >> .env && docker compose up -d app
  ```

  Connect by an address the certificate names (the node IP or its host name — Proxmox includes both).

## Admin scripts and Ansible

Saved scripts (Scripts page) and Ansible playbooks run in **cc-runner**, not in the app: the job gets a clean environment
and sees none of the app's secrets (session key, database password, Proxmox and Cloudflare tokens). It has the Ansible
key (`terminal-keys`) and the site's `known_hosts`. Mount your own Ansible inventory over `/runner/ansible/inventory.yml`
of the `runner` service in `docker-compose.override.yml`.

Without Docker, put the inventory in the install folder as `ansible-inventory.yml` and run the installer again: it
tells the runner where the file is. The runner remembers host keys in its own `/var/lib/cmd-runner/known_hosts`
(it cannot write `data/ssh`), so the first playbook to a machine records its key there.

## Equipment registry (Inventory)

The Inventory page is the registry of physical equipment: locations (nested: company → city → building → room),
racks in each location, devices with serial and asset tag, their interfaces (MAC, IP), components (disks by bay, PSUs,
cards) and cables between interfaces. Every change is journaled and can be rolled back by an admin. Export: CSV.

- **First fill.** On an empty registry, *Import from site.json* creates a location and a rack from `site.json → rack`
  and `devices` (USB links become cables). From then on the registry is the source: monitored devices with a template
  and a rack draw the diagram on Infrastructure, and their MACs label the switch ports. Until the registry has such
  devices, `site.json` is used — the move has no downtime.
- **Discovery.** CMD compares what it sees with what is recorded: disks in shelf and backplane bays, the Proxmox host
  disks, switch ports with exactly one learned MAC (→ cables), and host snapshots (below). Parts, ports and cables are
  recorded by themselves and journaled as `discovery:<source>`; a disk not seen for 3 days, while its server is read, is
  marked removed. Discovery never deletes, never touches a field a person edited, and never changes a manual cable. A new
  *device* is announced at the top of Inventory, and a person says where it stands.
- **Places.** Two devices cannot take one unit; boxes narrower than the rack share a shelf. A device with no position stands
  beside the rack.
- **Patch panels.** Every port has a front (`port5`) and a rear (`rear5`); a connection is followed through the panel to the
  device behind it.
- **Rack view** — `/inventory/rack/<id>`: front and rear by U; heights come from the device templates.

- **Disk shelves.** A shelf joined to a server by SAS (HPE D3710 and alike) is a device of its own: the agent reads which
  bay each disk stands in (SES), and the disks are drawn and recorded in the shelf, not in the server. A disk behind a RAID
  controller shows as an occupied bay without a model.

### Host snapshots: the agent (recommended)

`agent/` is one static binary that reports a server to CMD: the chassis as the firmware describes it
(vendor, model, serial, SMBIOS UUID), the network cards with their MACs, the disks with serials, WWNs and
SMART health. It needs nothing installed on the host, gets a token of its own instead of sharing one, and
keeps a snapshot on disk while CMD is unreachable. It runs no command
the hub sends; a collector can carry out a short list of named requests, each of which root there can forbid (below).

In CMD, **Settings → Agents** (admin) is the whole management side: the invitation form, the token shown once
with the ready command beside it, and the list of servers — version, system, site, when each last reported,
whether it has gone quiet, and a Revoke button. Over the API the same thing is
`POST /api/agents/tokens`, `GET /api/agents` and `DELETE /api/agents/<id>`.

There are three ways in, and they differ only in how the files reach the server.

**One command, when the server can reach the hub.** The hub serves the installer and the binary itself, so
nothing is copied by hand:

```bash
# on the CMD host, once: the binaries the hub hands out (Go is not needed — they build in a container).
# Enrolling the hub itself has already built its own architecture; this adds the others — arm64, Windows, macOS.
cd agent && ./build.sh all && ./fetch-vmagent.sh

# on the server, as root — the token comes from Settings → Agents
curl -fsSL https://cmd.example.com/install | sh -s -- --token cmd-enrol-…
```

`/install` is a bootstrap: it works out the architecture, fetches the agent, the units and `install.sh`
from that same hub, checks the download against the hub's checksum and runs the installer. Every option
after `--token` is passed through (`--device srv-01`, `--metrics scrape`, `--no-metrics`, `--scrape
127.0.0.1:9104`). It is served without a session on purpose — there is no secret in it; the invitation is
the secret and it is typed by whoever runs the command. The hub says what it can hand out: if the binary for
that architecture was never built, the command stops with "run agent/build.sh all" instead of half-installing
something.

**Updating servers later.** After the hub itself is updated, Settings → Agents marks the servers that are
behind, and its *Update* button updates them (agents from 0.7.0). An older one is updated once on the server itself, as root
and with no invitation: `/usr/local/bin/cmd-agent-update`, or `curl -fsSL https://cmd.example.com/install | sh -s --
--update` when it is too old to have that command. A server can refuse updates from the hub: `cmd-agent update off`. By hand: `cmd-agent-update`, or `cmd-agent-update --auto on` for once a day (agent/README.md,
"Updating"). A server in another
network updates through the private link; the page shows it the line for that.

**A package, for a fleet.** `.deb` and `.rpm` are built on the hub with `agent/package.sh` and served from
the same place. The package puts the files in place; enrolling is a separate step, because the invitation
belongs to an admin and not to a package:

```bash
# on the CMD host
cd agent && ./package.sh                      # dist/cmd-agent_<version>_amd64.deb and the .rpm

# on the server
apt install https://cmd.example.com/install/cmd-agent-amd64.deb     # or dnf install …/cmd-agent-x86_64.rpm
cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-…
systemctl enable --now cmd-agent.timer
```

A packaged install puts the binary in `/usr/bin` (`/usr/local` is for what no package manager owns) and
leaves `/var/lib/cmd-agent` alone when it is removed: the token and the client certificate are the server's
identity, and removing a package is not the decision to give that up — revoking the server in CMD is.

For a whole fleet at once there is an Ansible playbook, `cmd-agent-install.yml`, which does exactly the
three commands above on every host of the inventory and skips a host that is already enrolled:

```bash
docker exec cc-runner ansible-playbook -i /runner/ansible/inventory.yml \
  /runner/ansible/playbooks/cmd-agent-install.yml \
  -e cmd_hub=https://cmd.example.com -e cmd_token=cmd-enrol-…
```

Create the invitation with as many uses as you have servers (Settings → Agents, "how many servers").

**By hand, when the server cannot reach the hub at all** (an isolated network, no DNS yet):

```bash
cd agent && ./build.sh

# copy the folder to the server (it needs neither Go nor Docker — only the binary and systemd)
rsync -a ../agent/ root@server:/root/cmd-agent/      # the trailing slashes matter: contents, not the folder

# on the server
cd /root/cmd-agent && sudo ./install.sh --hub https://cmd.example.com --token cmd-enrol-…
```

Two things people trip over:

- **The server was enrolled before.** Nothing special is needed any more: the installer compares the hub it
  was given with the one in the settings, tries the token it finds, and enrols the server again when the hub
  changed or the hub no longer accepts that token. `--force` now only rewrites the settings file and
  `scrape.yml`. To take the agent off a server completely: `cd /opt/cmd-agent && ./install.sh --uninstall`,
  or `agent/cleanup.sh` — the script behind it, which needs nothing but itself: copy it to a server whose
  `/opt/cmd-agent` was deleted by hand and it still finds what is there. `--node-exporter` takes the
  exporter too, `--dry-run` only says what it would remove.
  (the server stays in CMD until it is revoked there).
- **The exporter is not on `127.0.0.1:9100`.** Common when node_exporter was installed earlier for another
  monitoring system. Pass `--scrape address:port`, or the server enrols and its charts stay empty.
  `ss -lntp | grep exporter` says who listens where.
- **This site already has its own Prometheus.** `--metrics scrape` installs nothing for metrics and says
  what to point that Prometheus at; the server still reports its inventory. CMD then shows no graphs for it,
  which is said on the server's page rather than looking like a fault. `--metrics none` leaves out metrics
  altogether.

**The server finds itself on the shelf.** Nobody needs to type `CMD_DEVICE` any more: the snapshot carries
the chassis serial, and a registry device with that serial is the device this server is. From then on its
disks and cards land on that device instead of proposing a new one. A device that already answers for
another live server is left alone, and when two servers report the same serial or SMBIOS UUID, Settings →
Agents says so on both of them — CMD merges nothing by itself, because a badly cloned virtual machine can
carry its template's UUID.

`rsync -a` keeps the executable bit. Copied another way (scp without `-p`, a file manager, a share) the
installer arrives unexecutable and says `./install.sh: Permission denied` — `chmod +x install.sh` fixes it,
or run it as `bash install.sh …`.

The build happens on the hub on purpose: a server in production usually has no compiler and no Docker, and the
binary is static — the same file runs on Debian 9 and on Trixie.

#### Where the servers show up

**Servers** in the menu lists every server that reports, grouped by location, and each one opens its own page:
what it is, what it reports now and its last day. On a site installed without a virtualisation platform
(`CMD_SOURCE=none`) that list is also the first screen after signing in — there is no node of our own to show.

A server carries two things people choose: its **location** (a city, a data centre, a rack — whatever the site
calls a place), which comes from the invitation and can be changed later, and its **name**, which an admin sets
on the server's page. The name is what CMD shows everywhere; the hostname stays visible on the server's own
page, because that is where it is needed when something does not add up.

An enrolled server is also offered to the registry as a device, with the chassis, disks and interfaces from its
snapshot — accept it on the Inventory page, or let the automatic mode accept it for you.

#### Reaching the hub

The agent pushes, so there is exactly one requirement: **the hub's address answers from the server**. The server
itself never has to be reachable from the hub — no inbound port, no fixed address, NAT and a dynamic IP are fine.
How to give the hub such an address depends on the site, so here is the whole set, worst case to best:

| Way | What it costs | When it is the right one |
|---|---|---|
| **A name on your reverse proxy** — `cmd.example.com` → the hub's address, TLS terminated there | one server block; nothing already published changes | there is already an nginx / Traefik / Caddy holding 80 and 443 at that address — the usual case |
| **HTTPS on a public address** — the hub's own name and certificate | a DNS record and a certificate | the hub lives in a data centre or on a static address |
| **A spare port on the router** — forward e.g. 8443 to the hub, nothing else touched | one port-forward rule, and a certificate: do not send tokens over plain HTTP across the internet | 80 and 443 at that address are already taken by something you must not touch |
| **WireGuard** — the hub has an address only inside the tunnel | a key pair per server, one `wg` interface each, one open UDP port on the hub's side | the safest of the lot: CMD is not on the internet at all. The right answer wherever somebody administers the network |
| **ZeroTier / Tailscale** — the same idea over someone else's relays | a client on the hub and on every server; no router change at all | NAT on both sides and nobody to open a port |
| **Reverse SSH tunnel** — `ssh -N -R` from the hub; the hub appears on the server's own localhost | nothing to install; `autossh` or a systemd unit to keep it up | a test, a demo, or a single server you already reach by SSH |
| **Outbound tunnel** (Cloudflare Tunnel and the like) — the hub dials out, nothing is open anywhere | an account with the tunnel provider | the hub sits behind NAT you do not control |

Whatever you pick, two things hold. The address is just a line in `/etc/default/cmd-agent` (`CMD_HUB_URL`) and can be
changed later — re-enrolling is not needed. And plain HTTP belongs in a closed network or inside a tunnel only: the
token travels in a header, so across the internet it needs TLS.

#### Mutual TLS — the agents' own listener

The hub signs a client certificate for every agent at enrolment, and from then on an agent's call carries that
certificate **as well as** its token. Two things follow for the installation:

- **The certificate authority is made for you.** `install.sh` runs `scripts/agent-ca-init.sh`, which creates
  `data/agent-ca/` — the CA (ten years, its key never leaves the hub) and the certificate of the listener below.
  It is never overwritten on a second run: overwriting it would lock out every agent at once. Back it up with the
  database. `CMD_AGENT_SANS` adds the names and addresses agents dial, when they are not the host of
  `NEXTAUTH_URL` and this machine's own addresses.
- **Client certificates need a listener of their own**, published by compose on `CMD_AGENT_PORT` (48100 by
  default) and reachable at `CMD_AGENT_URL`, which is what the agent is told to use. The port people open in a
  browser stays exactly as it was — turn client-certificate checking on there, and every browser starts asking
  every user for a certificate. Nothing listens on the agents' port until the CA exists, and while
  `CMD_AGENT_URL` is empty the hub signs **no** certificate at all: an agent holding one with nowhere to
  present it would be refused everywhere, so agents stay on their token until that address is set.
  `install.sh` fills it in with this machine's own address, so a fresh site issues certificates from the
  first enrolment; switching the private link on is what changes it to the address inside the tunnel.

A certificate cannot survive a corporate proxy that opens TLS — such a proxy is a man in the middle by
construction — so `CMD_AGENT_MTLS=0` on the agent keeps that server on its token, and CMD marks it as
"token only" in Settings → Agents rather than hiding the fact.

The tunnel, in full, because it is the one that needs no preparation at all:

```bash
# on the hub: publish its port 48000 as 127.0.0.1:18080 on the server
ssh -N -R 18080:127.0.0.1:48000 root@server
# then on the server
sudo ./install.sh --hub http://127.0.0.1:18080 --token cmd-enrol-…
```

The server's `sshd` must allow forwarding (`AllowTcpForwarding yes`, the default). Everything the agent and vmagent
send then goes through that tunnel; while it is down, vmagent keeps the metrics in its on-disk queue and the agent
keeps its last snapshot, so both catch up when it comes back.

The install writes `/etc/default/cmd-agent`, enrols the server, sends the first snapshot, enables an hourly
timer — and, if `dist/` holds a vmagent, sets up metrics as well (next section). Running it again is safe.
Details and settings: [agent/README.md](agent/README.md).

### A Windows server

The same agent, the same invitation, the tool Windows already has. Build the binary on the CMD host — the
Windows machine needs no compiler and nothing from the internet but the hub itself — copy the `agent` folder
over, and run the installer in PowerShell **as an administrator**:

```bash
cd agent && ./build.sh amd64 windows     # dist/cmd-agent-<version>-windows-amd64.exe
```

```powershell
.\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-…
```

It installs `C:\Program Files\cmd-agent\cmd-agent.exe`, keeps its settings and this server's own token in
`C:\ProgramData\cmd-agent` (open to Administrators and SYSTEM only), sends the first snapshot and registers
the scheduled task **CMD agent** — at startup and then every hour, as SYSTEM, so no password is stored
anywhere and the serial and the disks are readable with nobody signed in. `-Uninstall` removes all of it.

Windows Server 2012 and newer, and Windows 10/11. What the snapshot says comes from the system's own
management data (CIM, and the older WMI path on anything that has no `Get-CimInstance`): vendor, model,
serial, UUID, the system's own name for itself, the physical network cards and the disks; with
smartmontools installed, disk health too. **Metrics are a separate step on Windows** — they need
`windows_exporter` next to vmagent — while the inventory side works as it does on Linux.

### Windows without an agent — one machine reads the others

A Windows the agent is not built for (2008, 2003), or a machine nothing may be installed on at all, is read
**by another Windows at the same site**: WMI over WinRM, which is how Windows has always read Windows. That
machine is called a collector.

1. In **Settings → Agents**, create the invitation with the **collector** box ticked. The hub accepts a
   snapshot of another machine only from an agent an admin made a collector — a plain agent that tries is
   refused and the attempt is written to the audit log.
2. Install that one machine with an account that may read the others:

   ```powershell
   .\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-… -CollectUser 'DOMAIN\reader'
   ```

   The password is asked for once and kept in `C:\ProgramData\cmd-agent\collect-password`, which only
   Administrators and SYSTEM can read. With no account given, the collector uses its own machine account —
   how a domain does it.
3. List the machines to read in `C:\ProgramData\cmd-agent\targets.conf`, one per line (`host`, optionally
   an account for that line alone). A second scheduled task, **CMD agent collector**, then reads them on the
   same rhythm as its own snapshots; `cmd-agent collect` runs it by hand.

On the machine being read, WinRM has to answer (`Enable-PSRemoting -Force`, or the domain's policy); where
only the old DCOM path is open, the collector falls back to `Get-WmiObject`, which an untouched 2012
answers. A machine that is off or refuses is reported and skipped — the rest are still sent.

A collected machine then looks like any other server in CMD: on the map, in the server list, in the
registry's discovery, saying who reports it. It has **no token of its own** — it never calls CMD, so there is
nothing it could authenticate with. Revoke the collector and its machines simply stop being updated.

### A Proxmox host, a switch or an iDRAC with nothing installed on it

The same collector reads them over the network, with a login typed in CMD. Any collector on Linux does it — a small
container on that very Proxmox is enough.

1. Open CMD over **https://** — passwords are not accepted otherwise — and go to **Settings → Sources**.
2. **Add a source**, choose what it is, give the address and the login:

   | What | Login |
   |---|---|
   | Proxmox | a user with the role **PVEAuditor** on `/` — `cmd@pve` and its password, or an API token as `cmd@pve!name` and its secret. `root@pam` works too, but gives more than is needed |
   | Switch | an SNMP community for reading (SNMPv2c), or an SNMPv3 user with authentication and AES-128 encryption; to change ports from CMD, a community for writing as well, or a user that may write |
   | iDRAC / iLO | a user of the controller that may only read, made for CMD alone; and which of the site's servers the controller sits in |

   A user for Proxmox, made on its own shell:

   ```bash
   pveum user add cmd@pve --password
   pveum acl modify / --users cmd@pve --roles PVEAuditor
   ```
3. Within a quarter of a minute the row says how it went: connected, wrong password, no answer, or what the login is
   not allowed to see.

A Proxmox host then stands in the list of servers with its node, disks, SMART, storage, containers and virtual
machines, and is offered in **Inventory**; a switch is offered there too, and its ports, links and traffic are on the
site's page. An iDRAC, iLO, XCC or Supermicro controller adds temperatures, fans and power to the server it sits in: over
Redfish where it has it, over IPMI 2.0 (UDP 623) where it does not — iDRAC6, iLO3. For IPMI, switch on *IPMI over LAN* in
the controller and keep the password within 20 characters; IPMI is weak by design (whoever can reach the controller can
obtain a hash of a user's password to guess at), so give CMD a user and a password used nowhere else and keep
controllers in a network of their own. CMD reads them and changes only what an admin asks for in CMD:

| What | Where it is asked for | What the login must be | Forbidden on the collector by |
|---|---|---|---|
| fan speed | Setup → Modules, a switch for each server | an administrator of the controller | `/usr/local/bin/cmd-agent fans off` |
| turn a server on, off or restart it | the server's page; *turn on by itself* there does it after five minutes of silence, at most once an hour | an administrator of the controller | `/usr/local/bin/cmd-agent bmc-power off` |
| a port of a switch: name, VLAN, on/off, PoE | the switch's page | one that may write | `/usr/local/bin/cmd-agent ports off` |
| backups | the Backups page (see "Own backups") | see there | `/usr/local/bin/cmd-agent backups off` |

To raise a server that fell, its controller has to be read by a collector on another machine: the agent on the server falls with it.
A controller with a public address should accept logins from that collector's address only (*IP filtering* in iDRAC).

**The console of a switch** opens from its page, over SSH or telnet, for admins, when the `terminal` module is on. The login is typed in
the window and is not kept. For a switch at another site the connection goes through that site's collector, which has to let the terminal in.

**Where a figure comes from when a server has both a controller and an agent.** Every figure has one source. Temperatures, fans and
power: the controller over the network (it answers with the system off), else the sensors inside the system. Disks: whoever sees
the disk itself, and the other adds only what is missing. Processor, memory, pools and guests: the system. An agent on the server
itself also asks its controller from inside (`/dev/ipmi0`), which needs no address and no password.

The password is encrypted for that one collector the moment it is saved (X25519, AES-256-GCM). The hub cannot open it,
does not show it again, and a copy of its database does not give it away. The certificate of a Proxmox or a controller is remembered at
the first connection; when it changes, the password is not sent until somebody enters it again.

If the page says the agent on the collector is too old, run `/usr/local/bin/cmd-agent-update` there (with the path: `pct enter` leaves
`/usr/local/bin` out of it). To turn reading off on the
collector itself: `CMD_AGENT_SOURCES=off` in `/etc/default/cmd-agent`, then `systemctl restart cmd-agent-sources`.

### Metrics from a Windows server

The same two moving parts as on Linux, under the names Windows uses. On the CMD host, once:

```bash
cd agent && ./fetch-windows-metrics.sh      # windows_exporter + vmagent into dist/, checksums checked
```

Then on the server itself:

```powershell
.\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-… -Metrics push
```

That installs `windows_exporter` on `127.0.0.1:9182` and `vmagent` as services: the exporter is loopback
only, vmagent scrapes it and pushes remote-write to the hub with this server's own token. Nothing is opened
to the network and nothing is downloaded by the server being installed.

CMD asks a Windows server for different metric names than a Linux one (`windows_cpu_time_total` instead of
`node_cpu_seconds_total`, disks labelled `volume` instead of `mountpoint`, and no load average, because
Windows has none). It picks them from the OS the agent reports, so there is nothing to configure — but a
server whose OS CMD does not recognise is read as Linux, which costs an empty panel rather than a wrong
number.

### Power at a site CMD cannot reach into

CMD never opens a connection into a site's network; the agent calls out. So "switch that machine off" is
written down and waits for the site's own collector to pick it up — within half a minute — and carry it out
against the BMC over Redfish. The site's page shows what came of it, and keeps the journal of who asked for
what.

Three consents have to line up, and any one of them missing leaves the agent reporting and nothing else:

1. **The invitation** grants power: the **power** box next to **collector** in Settings → Agents. Only an
   admin nobody has limited may hand it out.
2. **The machine itself** allows it: `./install.sh --hub … --token … --power`, which writes
   `CMD_AGENT_POWER=on` and enables `cmd-agent-power.timer`. Delete that line, or disable the timer, and the
   permission is back in the machine's own hands.
3. **The call** carries the client certificate as well as the token. Power is the one thing a token alone
   cannot do.

On the asking side: an admin who may control that site, the exact phrase naming the site typed out, and one
of three actions — power off, restart, power on. The request expires after five minutes, and the collector
refuses any address that is not a `redfish://` line in its own targets file.

### Metrics from a server: vmagent → VictoriaMetrics

Inventory travels in the agent's own snapshot; **metrics travel as Prometheus remote-write**, because that
problem is solved: `vmagent` already keeps an on-disk queue, retries and relabels, and CMD ships
`cc-victoria` (VictoriaMetrics, one node) as the receiver. Nothing of ours sits in the metrics path.

`agent/install.sh` does this part too. On the CMD host the binary for its own architecture is already
there — enrolling the hub into its own CMD fetched it — and for any other architecture, once:

```bash
cd agent && ./fetch-vmagent.sh     # dist/vmagent-<version>-linux-amd64, out of the image CMD already pulls
```

After that every `sudo ./install.sh --hub … --token …` also sets metrics up on the server:

| What it does | Where |
|---|---|
| vmagent as a service under its own unprivileged user | `cmd-vmagent.service`, user `cmd-vmagent` |
| what to scrape — `127.0.0.1` only, so no port is opened to the network | `/etc/cmd-vmagent/scrape.yml` |
| hub address, token file, how much queue may sit on disk | `/etc/default/cmd-vmagent` |
| the queue while the hub is unreachable | `/var/lib/cmd-vmagent/queue` |

The token is not copied: the file becomes `640 root:cmd-agent` and vmagent reads that one secret through the
group. Re-enrolling the server keeps those permissions and restarts vmagent with the new token.

Flags: `--no-metrics` (inventory only), `--scrape host:port` (one more local exporter, repeatable),
`--metrics-queue 2GB` (the default is 1GB).

`node_exporter` is not part of CMD: install it from your distribution's package (`prometheus-node-exporter`
on Debian/Ubuntu) and leave it on `127.0.0.1:9100` — vmagent finds it there. CMD's own extra collectors
(disk shelf, switch over SNMP, flows) are textfiles for the same node_exporter, see `deploy/`.

What the hub does with that request:

1. nginx asks `cc-app` whether the Bearer token belongs to a live, unrevoked agent (`/api/agent/authz`).
2. On yes, the body goes to VictoriaMetrics **with the agent's own identity stamped on every series**
   (`cmd_agent`, `cmd_host`), taken from the database row behind the token — never from the body.
   A server cannot write metrics as another server, even if it tries to set those labels itself.
3. Revoking the agent stops its metrics at once, with the same button that stops its snapshots.

Retention is 13 months (`CMD_METRICS_RETENTION`). VictoriaMetrics accepts samples with past timestamps, which
is the point: while the hub is unreachable vmagent queues on disk, and when the link comes back the history
fills in **for the whole outage**, not from the moment of return. Back it up with `vmbackup` alongside the
database backup.

#### Where the charts read from

A site with no Prometheus of its own reads its own store: the installer writes `http://victoria:8428` into
`site.json → prometheus.url`, and that is where the agents' metrics are. VictoriaMetrics answers the same query API,
so charts, tiles and the Setup page need no change. Fill in your own Prometheus address instead and CMD reads that
one — one source at a time, not both.

Two things follow from how vmagent is set up. It scrapes `127.0.0.1:9100` on every server, so the `instance` label
reads the same on all of them, and what tells servers apart is `cmd_host`, stamped by the hub from the token. One
server therefore charts correctly with `rack[].metrics.instance = "127.0.0.1:9100"`; drawing **several** servers from
agent metrics alone needs the charts to filter by `cmd_host`, which they do not do yet — until then those sites need
a Prometheus of their own.

### Host snapshots: the older shell script

`deploy/host/cmd-sync/` does the same with one token shared by every host (needs `jq`, `lsblk`, `ip`, `curl`).
It keeps working, so nothing has to be migrated at once; new servers should get the agent instead:

```bash
install -m 755 cmd-sync /usr/local/bin/cmd-sync
install -m 600 cmd-sync.default /etc/default/cmd-sync      # CMD_SYNC_URL, CMD_SYNC_TOKEN (from .env), CMD_DEVICE
install -m 644 cmd-sync.service cmd-sync.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now cmd-sync.timer
cmd-sync --dry-run                                          # what it would send
```

`CMD_DEVICE` is the id of the server in the registry; empty — CMD matches by host name. Disks behind a RAID controller
are not visible to the OS — the bay data (SMART, enclosure) covers them; the controller's virtual disk is skipped.

## Database backup

The Backup button in Settings (and on the Backups page) and a daily timer on the Proxmox host run the same script (`app/scripts/backup.sh`):
a verified `pg_dump` into `CMD_BACKUP_DIR`, the last two kept (or as many as a database plan on the Backups page says). Install the timer on the host:

```bash
install -m 755 deploy/host/cmd-backup/cmd-backup /usr/local/bin/cmd-backup
install -m 644 deploy/host/cmd-backup/cmd-backup.service deploy/host/cmd-backup/cmd-backup.timer /etc/systemd/system/
[ -e /etc/default/cmd-backup ] || install -m 644 deploy/host/cmd-backup/cmd-backup.default /etc/default/cmd-backup
# set CMD_CT= to the VMID of the container that runs CMD, then:
systemctl daemon-reload && systemctl enable --now cmd-backup.timer
```

A run missed while the host was off happens at the next boot; the script waits until cc-app is healthy.

## Own backups

**Backups → Own backups** makes copies by plans of your own: which containers and VMs (or CMD's database), to which
storage, on which days, at what time and how many to keep. It is off until an admin turns it on. The copies are ordinary
Proxmox backups, restored in Proxmox as usual. CMD removes only copies made by the same plan, past the number it keeps;
other jobs and their copies are left alone. A plan more than two hours late (the hub was off) is skipped and marked.

The account CMD uses needs two rights more than `PVEAuditor`, `VM.Backup` and `Datastore.AllocateSpace`. On the Proxmox host:

```bash
pveum role add CMDBackup -privs "VM.Backup Datastore.AllocateSpace"
pveum acl modify / --users cmd@pve --roles CMDBackup
```

| How CMD reaches this Proxmox | What else |
|---|---|
| through a collector (Settings → Sources) | nothing |
| through the agent's tunnel | instead of the two commands above, on the host: `cmd-agent-setup-proxmox --backups` |
| itself, by `PROXMOX_HOST` in `.env` | give the role to the user of `PROXMOX_POWER_TOKEN_ID`, or of `PROXMOX_TOKEN_ID` when there is no second token |

## Access

- CMD is opened at `https://<host>:48443` (`CMD_HTTPS_PORT`); `http://<host>:48000` sends a browser there. See "HTTPS" below. To the internet, expose it only through your own reverse proxy.
- Login is protected against brute force: five failures from one address block that address for 15 minutes (`LOGIN_MAX_FAILS`, `LOGIN_LOCK_MINUTES` in `.env`). Behind Cloudflare the visitor's address is taken correctly (`nginx/conf.d/00-realip-cloudflare.conf`; refresh the Cloudflare ranges now and then).
- After the first sign-in delete `ADMIN_PASSWORD` from `.env`: it is only used to create the first admin.
- ZeroTier: for live members on the VPN tab set `ZEROTIER_API_TOKEN` (my.zerotier.com → Account → API Access Tokens).
- If Prometheus requires a password (basic auth), set `PROMETHEUS_USER` and `PROMETHEUS_PASSWORD` in `.env`.
- Without login only the login page, invitations and `/api/health` are reachable; Prometheus scrapes `/api/metrics` from the internal address. nginx answers `/api/metrics` only to private networks and loopback (behind a proxy that sets `X-Forwarded-For`, the visitor's address is what counts). If your proxy does not pass the address on, set `CMD_METRICS_TOKEN` in `.env` and give Prometheus the same value (`authorization: { credentials: … }` in the `cmd` job).
- Roles: `admin` — power, terminal, scripts, site editor; `editor` — docs, wiki, alert silences, the equipment registry (deleting there is admin); `viewer` — read-only. The role is checked against the database on every request: a deleted or demoted user loses access at once, a password change ends the other sessions.

## HTTPS

**On by default, with nothing to buy or configure.** At start the application makes a small certificate authority of
its own and a certificate for this machine's names and addresses, and renews that certificate by itself
(`data/web-tls`, `app/src/lib/webTls.ts`). No domain, no internet, no outside service.

**The browser warns until it is told once.** Settings → System → HTTPS → "Download the trust file", then add it on each
computer CMD is opened from; the steps for every system are on that page. The installer prints the SHA-256 of the
file, to compare. The authority is limited to private addresses, local names and this hub's own names, so even its stolen
key could not be used to imitate any other site.

**A certificate of your own**, when there is a domain. It does not matter where the domain was bought:

1. in the domain's DNS add an A record, for example `cmd.example.com` → the hub's address (a private one is fine);
2. get a certificate for that name — from the registrar, or from your company's PKI — as PEM files;
3. Settings → System → HTTPS → "A certificate of your own": the name, the certificate, the key.

CMD checks it before use (the key, the name, the dates, the chain) and serves it for that name beside its own, so the old
address keeps working and a mistake cannot lock anybody out. Purchased certificates have to be replaced by hand when
they end; the page and the log say so 30 days ahead. A Cloudflare *Origin CA* certificate will not do: only Cloudflare trusts it.

**What stays on the plain port:** joining servers (`/install`, `/api/agent/…`), the host's snapshot, `/api/metrics` and
`/api/health`. Agents bring their own certificates or the private link. Everything else is redirected.

**When it does not switch by itself.** `install.sh` moves the site to HTTPS only when `NEXTAUTH_URL` is exactly
`http://<host>:<CMD_PORT>`. Behind a reverse proxy the address is the proxy's and stays. `CMD_HTTPS=off` in `.env` keeps
plain http. If the machine's address changes, run `./install.sh --update`: the certificate then covers the new one.
After the switch everybody signs in once more.

## Several sites in one CMD

One CMD can look after more than one object: your own home lab, a customer's office, a floor in a data
centre. Each of those is a **site**. Inside a site there are locations (a room, a rack, a city), and in them
the machines. The installation as a whole is not a site — it is just CMD.

A fresh installation already has one site, created for the machines you install it for, and everything new
lands in it unless you say otherwise. You only have to think about sites once there is a second one.

**Adding a site** — a site's page → **Name and other sites** → Add. Give it a name people will recognise ("Warsaw office"); the short
latin name used in links is made for you.

**Where a site's data comes from.** A site with agents needs nothing else: an agent reports to the hub by
itself and the hub knows which site it belongs to. A site that has its own Prometheus, Loki or Alertmanager
gets them as connections: the site's page → **Name and other sites** → Connection. The address is stored as you typed it; a
token or a password is encrypted before it is written down, with the key from `CMD_SECRET_KEY`. **Check** next
to a connection asks that address whether it answers, so an empty chart is never a mystery.

A stored connection wins over `.env` and `site.json`, and it applies within half a minute — no restart. Delete
it and the address from `.env` takes over again. Where the connection carries a user and a password, they are
sent as basic auth; a single token is sent as a bearer token. The site's own **Proxmox** is not offered here
yet: reading a second platform needs the per-site collector, so until then Proxmox stays in `.env`.

`CMD_SECRET_KEY` is written by `install.sh` into `.env` (`openssl rand -base64 32`). Keep it: change it and
the stored connection secrets can no longer be read, and every connection has to be entered again. An
installation made before this existed has no such line — CMD then derives a key from `NEXTAUTH_SECRET`, so
nothing breaks, and adding `CMD_SECRET_KEY` later means re-entering the connections.

**Putting a server in a site.** The invitation decides: Settings → Agents → the invitation form has a site
field as soon as there is more than one site, and a server that enrols with that invitation lands there. An
invitation made before sites existed means the site CMD was installed for. A server can be moved later from
its own page — the field appears next to its name and location.

**Removing a site** needs it to be empty: move its servers and devices first. The site CMD was installed for
cannot be removed at all, because it is what everything with no site of its own falls back to.

**Who sees which site.** Settings → Access → "Who sees and does what". A person with no entries there is not
limited: their role decides everything, which is how a single-site installation works. Add one entry and they
see only what is listed:

- a whole site — every machine in it;
- one device — that device alone, and the site only as the way to reach it;
- "and control" says whether they may change things, or only look at them.

Entries beat the role, on purpose: a new admin can be handed one site to run and nothing else. The limits are
applied on the server, to the equipment registry, the server list and the map alike, not only to what the
menu offers.

## Auto-discovery and the Setup page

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
./install.sh --update               # after git pull in the clone; --verbose shows every step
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

## Removing a site

```bash
cd ~/command-center
docker compose down -v          # containers, network and the data volumes (the database goes with them)
cd .. && sudo rm -rf command-center
```

`sudo` is not optional in the second command: the SSH keys CMD generates (`terminal-keys`, `host-shutdown-key`,
`firewall-key`) belong to the user inside the container, not to the person who installed CMD, so a plain
`rm -rf` stops on them with "Permission denied" and leaves the folder half-deleted.

Agents on other servers are a separate thing and keep running: remove each with
`sudo systemctl disable --now cmd-agent.timer cmd-vmagent` on that server. Revoking the server in
**Settings → Agents** also stops the hub accepting anything from it.

## Known limitations

- Several servers reporting through agents share the `instance` label (`127.0.0.1:9100`): the charts cannot yet
  separate them by `cmd_host`. One server per site, or a Prometheus of your own.
- Two shelves of the **same model** on one server cannot be told apart by the collector.
- Disk SMART data is matched by device name (`sda`…) regardless of the server — with two servers that have disks this may mix up.
- SAS cables are drawn to the server's first shelf; lines to additional shelves are schematic.
- Installation is the `install.sh` wizard in a terminal; after that the site description can be edited in the web UI.
