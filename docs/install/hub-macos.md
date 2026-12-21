# The hub on macOS

CMD is Linux containers, so on a Mac it runs under Docker Desktop, or under Colima if you prefer not to
install Docker Desktop:

```bash
brew install colima docker docker-compose
colima start --cpu 2 --memory 4
```

Then the ordinary install:

```bash
git clone https://github.com/Newqida/CMD.git command-center && cd command-center
./install.sh
```

The installer knows Homebrew, so a missing `python3` or `openssl` is offered the same way as on Linux — with
one exception it says out loud, because Homebrew cannot install it for you: the Docker engine itself.

It also answers the browser-address question by itself with `https://localhost:48443`. Docker publishes the
port there, and a Mac's own address changes every time it joins another network, so it is not the address to
write down.

The installation goes to `/opt/command-center`, as on Linux.

## What is not here

- **The host-level features** — power, firewall, the backup timer on the hypervisor — are Linux and stay
  hidden on a Mac.
- **A hub on macOS without Docker** — launchd services in place of the containers — does not exist. The
  services road is Linux and systemd today. On a Mac, CMD runs in Docker.

## A Mac as a server, not as the hub

That needs none of the above: the agent installs on macOS with the same one command as anywhere else, and
the Mac then appears in CMD like any other server. See [agent-macos.md](agent-macos.md).
