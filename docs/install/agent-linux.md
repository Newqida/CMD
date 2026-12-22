# The agent on a Linux server

The agent is one static binary that reports a server to CMD: the chassis as the firmware describes it
(vendor, model, serial, SMBIOS UUID), the network cards with their MACs, the disks with serials, WWNs and
SMART health. It needs nothing installed on the host, gets a token of its own rather than sharing one, and
keeps a snapshot on disk while CMD is unreachable.

It reports only. There is no code in it that receives a command — except the one narrow case of power, which
has to be allowed on both sides and is described at the end.

## Before you start: how will this server reach the hub?

The agent pushes, so there is exactly one requirement: **the hub's address answers from this server**. The
server itself never has to be reachable from the hub — no inbound port, no fixed address, NAT and a dynamic
address are all fine.

This is the step people get wrong, and it costs an invitation. The command shown in Settings → Agents
carries **the hub's own address**, which is right for a server on the same network and wrong for a server
somewhere else. Decide first what this particular server will dial:

| Where the server is | What to pass as `--hub` |
|---|---|
| the same network as the hub | the address in the invitation, unchanged |
| somewhere else, behind your reverse proxy | `https://cmd.example.com` |
| somewhere else, over the private link | `http://10.77.0.1:48000` (after the first enrolment — see below) |
| a test over an SSH tunnel you opened | `http://127.0.0.1:18080` |

Plain HTTP belongs in a closed network or inside a tunnel only: the token travels in a header.

Get the invitation from **Settings → Agents** — what it is for, which site the server belongs to, how many
servers may use it, and for how long. The token is shown once.

## Road 1 — one command, when the server can reach the hub

The hub serves the installer and the binary itself, so nothing is copied by hand.

```bash
# on the CMD host, once: build the binaries the hub hands out (Go is not needed — they build in a container)
cd /opt/command-center/agent && ./build.sh all && ./fetch-vmagent.sh

# on the server, as root
curl -fsSL https://cmd.example.com/install | sh -s -- --token cmd-enrol-…
```

`/install` is a bootstrap: it works out the architecture, fetches the agent, the units and `install.sh` from
that same hub, checks the download against the hub's checksum and runs the installer. Everything after
`--token` is passed through — `--device srv-01`, `--metrics scrape`, `--no-metrics`, `--scrape
127.0.0.1:9104`, `--power`.

If the server reaches the hub at an address other than the one in the command, replace it: the installer
takes `--hub` as well as `--token`.

## Road 2 — a package, for a fleet

```bash
# on the CMD host
cd /opt/command-center/agent && ./package.sh      # dist/cmd-agent_<version>_amd64.deb and the .rpm

# on the server
apt install ./cmd-agent_<version>_amd64.deb       # or dnf install cmd-agent-<version>.x86_64.rpm
cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-…
systemctl enable --now cmd-agent.timer
```

The package puts the files in place; enrolling is a separate step, because the invitation belongs to an
admin and not to a package. The binary goes to `/usr/bin` — `/usr/local` is for what no package manager
owns — and `/var/lib/cmd-agent` is left alone when the package is removed: the token and the certificate are
this server's identity, and removing a package is not the decision to give that up. Revoking the server in
CMD is.

Two things to know about this road as it stands:

- **Metrics are a second step here.** The package carries `cmd-vmagent.service` and no vmagent, because a
  package manager has no hub to fetch one from. Once the server is enrolled, one command finishes the job:

  ```bash
  /usr/share/cmd-agent/setup-metrics.sh
  ```

  It fetches vmagent from the hub this server is already enrolled with, makes the account it runs under,
  writes the scrape list and the settings, and starts it — the same arrangement the other two roads make.
  `--scrape host:port` for an exporter that is not on `127.0.0.1:9100`, `--queue 2GB` for a bigger queue.
- **An older agent installed from a tarball shadows the package.** `/usr/local/bin` comes before `/usr/bin`
  in root's `PATH`, so a leftover `/usr/local/bin/cmd-agent` keeps running instead of the one you just
  installed, with its own settings file. `command -v cmd-agent` says which one you are about to run; remove
  the old one, or run `agent/cleanup.sh` first.

For a whole fleet at once there is an Ansible playbook which does exactly the three commands above on every
host of the inventory and skips a host that is already enrolled:

```bash
docker exec cc-runner ansible-playbook -i /runner/ansible/inventory.yml \
  /runner/ansible/playbooks/cmd-agent-install.yml \
  -e cmd_hub=https://cmd.example.com -e cmd_token=cmd-enrol-…
```

Create the invitation with as many uses as you have servers.

## Road 3 — by hand, when the server cannot reach the hub at all

```bash
cd /opt/command-center/agent && ./build.sh

# copy the folder to the server — it needs neither Go nor Docker, only the binary and systemd
rsync -a ../agent/ root@server:/root/cmd-agent/      # the trailing slashes matter: contents, not the folder

# on the server
cd /root/cmd-agent && sudo ./install.sh --hub https://cmd.example.com --token cmd-enrol-…
```

`rsync -a` keeps the executable bit. Copied another way — `scp` without `-p`, a file manager, a share — the
installer arrives unexecutable and says `Permission denied`. `chmod +x install.sh` fixes it, or run it as
`bash install.sh …`.

## What the install leaves behind

| What | Where |
|---|---|
| the binary | `/usr/bin/cmd-agent` (package) or `/usr/local/bin/cmd-agent` (script) |
| settings | `/etc/default/cmd-agent` |
| token, client certificate, spool | `/var/lib/cmd-agent/` |
| the hourly snapshot | `cmd-agent.service` + `cmd-agent.timer` |
| the power poll, if allowed | `cmd-agent-power.service` + `.timer`, every 30 seconds |
| the health of the disks, those behind a RAID controller too, every 2 minutes | `cmd-agent-disks.timer` |
| the reader of the site's sources, on a collector | `cmd-agent-sources.service`; its key is `/var/lib/cmd-agent/sources.key` |
| vmagent, when metrics were set up | `cmd-vmagent.service`, user `cmd-vmagent` |
| what vmagent scrapes | `/etc/cmd-vmagent/scrape.yml` |
| the queue while the hub is away | `/var/lib/cmd-vmagent/queue` |
| a copy to re-run or remove with | `/opt/cmd-agent/` |

## Check it, in this order

```bash
cmd-agent once                                   # silence means the snapshot arrived
systemctl list-timers cmd-agent.timer            # NEXT must hold a time
ls /var/lib/cmd-agent/spool | wc -l              # 0: nothing is waiting to be delivered
systemctl is-active cmd-vmagent                  # active, if you asked for metrics
```

**The second line is the one people skip.** A snapshot sent by hand proves the road to the hub; it does not
prove the schedule. A timer that shows `Trigger: n/a` and `active (elapsed)` will never fire again, and the
server then reports once at enrolment and goes quiet until the machine is rebooted. That was a real fault in
versions before 1.5.2 and it is worth checking whenever the units are touched.

On the hub, Settings → Agents should show the server as `reporting`, and its own page should show numbers
rather than dashes.

## Metrics

Inventory travels in the agent's own snapshot; **metrics travel as Prometheus remote-write**. vmagent
scrapes the exporter on `127.0.0.1` and pushes to the hub, which stamps the server's identity on every
series before storing it. Nothing of CMD's sits in the metrics path, and nothing is opened to the network.

Roads 1 and 3 do this for you when `dist/` holds a vmagent:

```bash
cd /opt/command-center/agent && ./fetch-vmagent.sh    # once per hub, per architecture
```

`node_exporter` is not part of CMD. Install it from your distribution (`prometheus-node-exporter` on
Debian and Ubuntu) and leave it on `127.0.0.1:9100`, where vmagent finds it. The one-command road installs
it for you when nothing answers there, and leaves an exporter that is already answering alone.

- The exporter lives somewhere else: `--scrape 10.0.0.5:9100`, repeatable for more than one.
- This site has its own Prometheus: `--metrics scrape` installs nothing and says what to point it at.
- No numbers wanted at all: `--no-metrics`.
- The queue may grow: `--metrics-queue 2GB` (1 GB by default).

The token is not copied for vmagent: the file becomes `640 root:cmd-agent` and vmagent reads that one secret
through the group.

## Moving a server to another address

The address is a line in `/etc/default/cmd-agent`, and changing it does not mean enrolling again:

```bash
sudo sed -i 's|^CMD_HUB_URL=.*|CMD_HUB_URL=http://10.77.0.1:48000|' /etc/default/cmd-agent
sudo sed -i 's|^CMD_METRICS_URL=.*|CMD_METRICS_URL=http://10.77.0.1:48000/api/agent/metrics|' /etc/default/cmd-vmagent
sudo systemctl restart cmd-vmagent && sudo cmd-agent once
```

`cmd-agent enrol --hub <new address>` also brings that settings file into line by itself and says so — in
versions before 1.5.2 it did not, and the old address quietly won.

## Power, for a site CMD cannot reach into

Three consents have to line up, and any one missing leaves the agent reporting and nothing else:

1. the invitation grants power — the box next to **collector** in Settings → Agents;
2. the machine allows it — `--power` at install, which writes `CMD_AGENT_POWER=on` and enables
   `cmd-agent-power.timer`;
3. the call carries the client certificate as well as the token. Power is the one thing a token alone
   cannot do.

The request expires after five minutes, and the collector refuses any address that is not a `redfish://`
line in its own targets file.

## The web terminal

To open a shell on this server from CMD's Terminal page, add `--terminal` to the install command, or run
`sudo cmd-agent-setup-terminal` later. It installs an SSH server if there is none, tells the hub the machine's
host keys and puts the terminal's key into root's `authorized_keys` (`--user` for another account), limited to
a shell. Details and what the hub refuses: `agent/README.md`, «The web terminal».

## The private link

When the hub has a WireGuard tunnel (`docs/install/private-link.md`), enrolment gives this server a place in
it, and the installer installs `wireguard-tools`, brings `cmd0` up and enables it at boot — the lines start
with `private link:`. Only the hub's address goes through the tunnel. `--no-vpn` keeps the server out.

## Taking it off

```bash
cd /opt/cmd-agent && sudo ./install.sh --uninstall     # or: sudo bash agent/cleanup.sh
```

Both are the same removal: the agent, the metrics and sensor exporters, the private link, the terminal's key,
the Proxmox token, the accounts. `cleanup.sh` needs nothing but itself — copy it to a server whose `/opt/cmd-agent` was deleted by
hand and it still finds what is there. `--dry-run` says what it would remove; `--node-exporter` takes the
exporter too.

**It removes what CMD installed and names what it did not.** An exporter that was already on the machine
when the agent arrived stays, and so do the distribution's packages. That line matters most on somebody
else's server, where a cleanup that reaches too far is a second outage caused by the first.

The server stays in CMD until it is revoked there.
