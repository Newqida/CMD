# The hub on Windows

CMD itself is Linux containers, so on Windows it runs on WSL2 underneath. One command arranges all of it.
In an **elevated** PowerShell:

```powershell
.\install.ps1
```

It sets up what CMD needs and then gets out of the way: WSL2, a Debian inside it, systemd inside that Debian
(one line in `/etc/wsl.conf` — Docker Engine is a service and a service needs an init), and then the same
`scripts/bootstrap.sh` as everywhere else, which installs Docker and CMD. At the end it prints the address,
the login and the password.

`-Distro`, `-Port` and `-Ref` decide the few things it chooses. `-OpenToNetwork` also makes CMD reachable
from the rest of the network.

**Docker Desktop is neither required nor installed.** It is not supported on Windows Server at all, which is
why this road does not depend on it. Where it is already running with WSL integration, the installer finds
that Docker and uses it. This is what makes Windows Server 2022 and 2025 ordinary cases rather than
exceptions.

## Three things worth knowing

- **Everything lives inside WSL, in the Linux filesystem.** On `/mnt/c` Docker cannot give the folders to
  uid 1001 — Windows has no such owner — and a repository cloned by Git for Windows arrives with CRLF line
  endings, which `bash` will not run. The installer keeps clear of `/mnt/c` for both reasons.
- **The address is `https://localhost:48443`.** WSL2 forwards it from Windows. The Linux address inside
  changes at every boot, so it is not the one to write down.
- **Reaching it from the rest of the network** needs a portproxy rule on the Windows side, because that
  Linux address is private to this machine. `-OpenToNetwork` adds it and the firewall rule, prints both, and
  says how to take them away again — and that it has to be redone after a restart.

## By hand, inside WSL

Still supported, and the road to fall back on when something above goes wrong:

```bash
sudo apt update && sudo apt install -y git python3 openssl openssh-client
cd ~                                  # the Linux home, NOT /mnt/c
git clone https://github.com/Newqida/CMD.git command-center && cd command-center
./install.sh
```

From there it is [hub-linux-docker.md](hub-linux-docker.md) in every detail.

## What is not here

The host-level features — power, firewall, the backup timer on the hypervisor — are Linux and stay hidden on
a Windows hub. Everything else is the same.

## Next

- A Windows machine as a **server** rather than as the hub needs none of this: [agent-windows.md](agent-windows.md).
