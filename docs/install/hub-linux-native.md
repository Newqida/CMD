# The hub on Linux, without Docker

Docker is not a requirement of CMD's, only the simplest way to get seven pieces running at once. Where it is
unwelcome — a company policy, an LXC container that would need `nesting=1`, a host where it is simply not
wanted — the same CMD installs as systemd services.

```bash
sudo ./install.sh --native
```

Everything up to the last step is identical: the same questions, the same `.env`, the same keys and
certificate authority. Only the last step differs. Instead of building images it installs PostgreSQL and
nginx from the distribution, fetches a pinned Node and VictoriaMetrics, builds the application and writes
four units.

| Service | What it is | Listens on |
|---|---|---|
| `cmd-app` | the application | `127.0.0.1:3000` |
| `cmd-terminal` | the SSH terminal and log stream behind `/ws/` | `127.0.0.1:3001` |
| `cmd-runner` | admin scripts and Ansible | `127.0.0.1:3002` |
| `cmd-victoria` | the store for the metrics agents push | `127.0.0.1:8428` |

The machine's own nginx serves the site: CMD adds `conf.d/cmd.conf`, generated from the very configuration
the container version uses, and touches nothing else — a machine that already serves something keeps
serving it. PostgreSQL is the distribution's, with a role and a database of CMD's own; an existing one is
never reset.

## Three things to know before choosing this road

- **Node and VictoriaMetrics come from their authors, pinned.** The version and its SHA-256 are in
  `scripts/native/runtime.sh`, and a download that does not match the hash is refused. No repository is
  added to the machine: what the rest of the system installs software from does not change.
- **The services run as `cmd`**, a system account with no shell, created by the installer
  (`CMD_SERVICE_USER` renames it). Each unit gets a sandbox in place of what the container gave: no new
  privileges, no capabilities, a read-only system with the installation's own folders named as exceptions.
- **An update is the same command.** `git pull` in the clone, then `sudo ./install.sh --update --native`.
  The database, the keys and `.env` are left alone.

## What a native install does not have

Two of the seven containers were about Docker itself, so there is nothing to replace.

- **`cc-docker-proxy`** existed to give the terminal read-only access to the Docker API. Gone.
- **Container log streaming** on the Logs page read that API. Natively the page lists the four services plus
  `nginx` and `postgresql` and streams their journal instead — the same window, a different source. It needs
  the `cmd` account in the `systemd-journal` group, which the installer arranges.

Everything else — agents, metrics, the terminal, Ansible, backups, the registry, the private link — works
exactly as it does in containers. The agents cannot tell the difference: they talk to nginx either way.

## Running it

```bash
sudo systemctl status cmd-app      # is it up
journalctl -u cmd-app -f           # what it says
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:48000/api/health
```

## In an LXC container

This is the road the bootstrap script chooses by itself inside an LXC container without Docker, because
Docker there would need `nesting=1` set on the host. Nothing else about the install changes.

If you also want the private link, the container needs the tunnel device, which it does not have by
default. On the host, in the container's configuration, then restart it:

```
lxc.cgroup2.devices.allow: c 10:200 rwm
lxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file
```

Without those two lines the tunnel says exactly that and stops, rather than failing in a way nobody can read.

## Next

- [agent-linux.md](agent-linux.md) — the servers this CMD is for.

The four services are bound to the loopback; the machine's own nginx is what faces outwards, on `48443`, `48000`
and, when agents use certificates, `48100`.
