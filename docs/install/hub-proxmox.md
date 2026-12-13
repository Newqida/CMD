# The hub on Proxmox VE

Proxmox does not support Docker on the host: a container engine there shares the kernel with the guests, and
a broken Docker is then a broken hypervisor. So on Proxmox, CMD goes into a container of its own — and one
script on the node does all of it.

```bash
curl -fsSL https://raw.githubusercontent.com/Newqida/CMD/main/scripts/bootstrap.sh | bash
# or, from a clone on the node:
bash scripts/proxmox/create-ct.sh
```

It makes a Debian 13 LXC container, installs CMD inside it and prints the address, the login and the
password. Run interactively it shows the settings it chose and asks once; every one of them can also be
given beforehand, and then it asks nothing.

| Variable | What | Default |
|---|---|---|
| `CMD_CT_ID` | VMID | the next free one |
| `CMD_CT_HOSTNAME` | the container's name | `cmd` |
| `CMD_CT_CORES` / `CMD_CT_MEMORY` | cores, memory in MB | `2` / `4096` — the application is built inside |
| `CMD_CT_DISK` | disk, GB | `24` with Docker, `20` without |
| `CMD_CT_STORAGE` | storage for the disk | `local-lvm`, or the first that takes a container disk |
| `CMD_CT_BRIDGE` / `CMD_CT_IP` | network | `vmbr0` / `dhcp`, or `10.0.0.50/24,gw=10.0.0.1` |
| `CMD_NATIVE=1` | systemd services inside instead of Docker | Docker |
| `CMD_PVE_TOKEN=0` | do not create a token for reading this Proxmox | it creates one |

## Three things it does for you

- **The token.** Standing on the node as root, the read-only token CMD reads Proxmox with is two commands
  rather than a trip through the web UI, so the script offers to create it: `cmd@pve!cmd`, role `PVEAuditor`,
  read-only on `/`. Take it away again with `pveum user token remove cmd@pve cmd`. The same step can be run
  on its own — `bash scripts/proxmox/token.sh` — on a node whose CMD lives elsewhere.
- **The certificate.** The cluster's own CA (`/etc/pve/pve-root-ca.pem`) travels into the container, so the
  API certificate is verified instead of trusted blindly. That needs the node to be reachable *by name* from
  inside the container, because the certificate carries its name and not its address. Where no name resolves,
  CMD is given the address, the certificate stays unverified, and the script says so.
- **`/dev/net/tun`.** The two lines the private link needs are added while the container is being made, so
  turning the tunnel on later is a decision inside CMD and not a trip back to the host.

Nesting (`nesting=1,keyctl=1`) is set only on the Docker road: a container that does not need a privilege is
not given one.

## On the node itself

Where Docker is unwelcome but a container is not wanted either, the services road fits: `./install.sh
--native` on the node. `./install.sh` without `--native` on a Proxmox node says all of this and asks before
going on.

Installed on the node, the install takes the node's own address, its name and the token from the machine it
is standing on, so the Proxmox questions answer themselves.

## In an LXC container you made yourself

`nesting=1` (and the `keyctl=1` feature) for the Docker road, or nothing at all for `--native`. The private
link needs `/dev/net/tun` passed through either way — see [hub-linux-native.md](hub-linux-native.md#in-an-lxc-container).

## Next

- The guests of this node appear by themselves, from the API token.
- Physical servers still need an agent: [agent-linux.md](agent-linux.md).
