# The private link (WireGuard)

An agent already reaches CMD over HTTPS with a client certificate, and CMD never reaches into the agent's
network. The tunnel adds one thing to that: **the agents' listener no longer has to be open to the world.**

It is off unless you ask for it.

## The easy way: at install

A fresh `./install.sh` (the Docker road) asks one question after the address of CMD:

```
Private link to agents over WireGuard: yes, or no — servers then report through a tunnel (yes/no) [no]: yes
Address agents dial for the tunnel: this machine's public IP or DNS name (forward 48400/udp to it) [192.0.2.10]: cmd.example.com
```

On yes it installs `wireguard-tools` on the hub (showing the command first), writes `CMD_VPN_ENDPOINT` to
`.env`, runs `scripts/vpn.sh init` and starts the tunnel container with the rest. In automation the same is
`CMD_VPN=yes CMD_VPN_ENDPOINT=cmd.example.com`. The services road (`--native`) has no tunnel container, and
does not ask.

Agents are then told the hub's address inside the tunnel (`CMD_AGENT_URL=https://10.77.0.1:48100`), and the machine
CMD runs on its ordinary one.

A server in another network cannot fetch the agent before it is in the tunnel. Lend it the hub's port over SSH once,
from a machine that reaches both, and it moves to the tunnel by itself:

```bash
ssh -R 127.0.0.1:48000:<hub>:48000 the-server
curl -fsSL http://127.0.0.1:48000/install | CMD_AGENT_HUB=http://127.0.0.1:48000 sh -s -- --token cmd-enrol-…
```

On the servers nothing has to be prepared: `agent/install.sh` installs `wireguard-tools` from the
distribution's repository when the hub has given that server a place in the tunnel, brings `cmd0` up and
enables it at boot. `--no-vpn` (or `CMD_AGENT_VPN=0` in `/etc/default/cmd-agent`) keeps a server out. The
machine CMD runs on enrols itself with `CMD_AGENT_VPN=0`: it is the end of the tunnel, not a peer in it.

## Turning it on later, on the hub

```bash
sudo scripts/vpn.sh init                 # the hub's key pair, once. It prints the endpoint to use next
```

`init` installs `wireguard-tools` if it is missing, and it needs root: it makes the hub's private key and the folder that key lives in, and that folder must
belong to root and be readable by the tunnel container — which runs as root with every capability dropped,
`DAC_OVERRIDE` included, so ordinary permission bits apply to it in full. A folder owned by the person who
ran the command is a wall the container cannot climb.

Then put the endpoint in `.env` and start the tunnel:

```bash
echo 'CMD_VPN_ENDPOINT=cmd.example.com:48400' >> .env
docker compose --profile vpn up -d
```

The endpoint is **the address and port an agent out there will dial**, not the hub's own address. On a home
connection that is your public address and the port you forwarded; behind a router, forward `48400/udp` to
the hub first, or nothing will ever hand-shake.

From then on **every server enrolling gets its place in the tunnel in the same answer as its certificate**.
The hub generates the key pair, keeps only the public half, and the agent writes `cmd0.conf`;
`agent/install.sh` installs WireGuard there if needed and brings the interface up. Nothing is typed on either
side. Servers enrolled **before** the tunnel was turned on get no place in it by themselves: enrol them again
(a new invitation and `agent/install.sh --token …`).

## What it looks like from the agent's side

The enrolment answers with three lines instead of one:

```
private link: configuration in /etc/wireguard/cmd0.conf; CMD is 10.77.0.1 inside the tunnel
private link: cmd0 is up
private link: enabled at boot (wg-quick@cmd0)
```

The interface is called `cmd0`, deliberately: a server that already runs WireGuard under another name keeps
it, and the two do not collide.

Inside the tunnel CMD is `10.77.0.1` and each agent gets its own address from `10.77.0.0/24` (`CMD_VPN_NET`
moves the range). The range is split so the two hands never collide: CMD issues `.2` upwards as servers
enrol, and `scripts/vpn.sh peer add` starts at `.200`.

## Moving a server onto the tunnel

Enrolling over whatever road the server already had is what hands it its peer. After that, point it at the
hub's tunnel address and the old road can go:

```bash
sudo sed -i 's|^CMD_HUB_URL=.*|CMD_HUB_URL=http://10.77.0.1:48000|' /etc/default/cmd-agent
# a server enrolled while CMD_AGENT_URL was set already holds a certificate: send its metrics to the
# agents' listener, which checks it — http://10.77.0.1:48000/api/agent/metrics is for a token-only one
sudo sed -i 's|^CMD_METRICS_URL=.*|CMD_METRICS_URL=https://10.77.0.1:48100/api/agent/metrics|' /etc/default/cmd-vmagent
sudo systemctl restart cmd-vmagent
sudo cmd-agent once                      # silence means it went through the tunnel
```

Check it from the server, and believe only what the checks say:

```bash
sudo wg show                                         # a handshake, seconds ago, and a keepalive
curl -s -o /dev/null -w '%{http_code}\n' http://10.77.0.1:48000/api/health      # 200
```

Once the servers you care about are in, point the agents at `https://10.77.0.1:48100` with `CMD_AGENT_URL`
and close `CMD_AGENT_PORT` on the firewall. CMD is then not on the internet at all.

## Managing peers

```bash
scripts/vpn.sh peer list                 # who may come in, and which were issued at enrolment
scripts/vpn.sh show                      # what the running tunnel says
scripts/vpn.sh peer add laptop-01        # a peer for something that is not an agent; printed ONCE
scripts/vpn.sh peer remove laptop-01     # revoke one of those
```

Three files make up the configuration, and knowing which is whose saves an argument with the tunnel:
`wg0.base.conf` is CMD's own end, `manual.conf` holds peers added by hand, and `peers/peers.conf` is written
by CMD itself from the database. Editing that last one by hand is pointless — it is rewritten whenever a
server enrols or is revoked, and the running tunnel notices within fifteen seconds.

## What the tunnel does and does not do

- **Each peer is allowed exactly its own address**, and a peer reaching through the tunnel may open exactly
  two destinations: the web port and the agents' port on nginx. The database and the metric store sit on the
  same Docker network and are deliberately unreachable from the tunnel. Forwarding is governed by an
  explicit firewall policy rather than by a default.
- **A peer's private key is never written down.** It is generated for one answer, handed to the agent and
  forgotten; the database keeps the public half and the address. Losing it is like losing the agent's
  token — enrol that server again, which replaces the peer.
- **The hub's own private key is not reachable from the application.** The container that runs CMD sees the
  public key read-only and writes one file, the peer list; the private key is in a folder it has no mount
  for.
- **Revoking an agent closes its tunnel too.** One act in Settings, not two.
- **Nothing of CMD runs in the tunnel container** — WireGuard and the tools to bring it up, nothing else.

## In an LXC container

WireGuard needs the tunnel device, which an LXC container does not have by default. On the host, in the
container's configuration, then restart it:

```
lxc.cgroup2.devices.allow: c 10:200 rwm
lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file
```

Without it the container says exactly this and stops, rather than failing in a way nobody can read. A
container made by `scripts/proxmox/create-ct.sh` already has both lines.

## When no handshake happens

In order, because each step depends on the one before it:

1. `docker compose --profile vpn ps` — is the tunnel container up, and has it stayed up? A container that
   starts and exits a second later is usually a file it cannot read, and `docker logs cc-vpn` says which.
2. On the hub, `scripts/vpn.sh show` — does the peer exist at all?
3. From outside, is `48400/udp` actually forwarded to the hub? This is the usual answer. UDP gives no
   refusal, so a missing forward looks exactly like silence.
4. On the server, `sudo wg show` — an endpoint but no handshake means the packets are not arriving;
   `CMD_VPN_ENDPOINT` is the first thing to re-read.
