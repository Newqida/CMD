# The hub on Linux, with Docker

The ordinary road. CMD runs as seven containers — eight with the private link switched on, which adds
the tunnel's own (docs/install/private-link.md) — and the machine needs Docker and very little else.

## What the machine needs

Docker with `docker compose` v2, plus `python3`, `openssl` and `ssh-keygen`. The installer works out the
package names for your distribution itself, shows the one command that would install what is missing, and
asks before running it — it installs nothing behind your back.

Comfortable: 2 cores, 4 GB of memory, 24 GB of disk. The application is built on the machine during the
install, which is what the memory is for; 2 GB is enough to run CMD but not to build it.

## From nothing to a running CMD

```bash
curl -fsSL https://raw.githubusercontent.com/Newqida/CMD/main/scripts/bootstrap.sh | bash
```

That is the whole install on a new machine: it works out what the machine is, installs what is missing,
fetches the latest release and hands over to `install.sh` — the same installer and the same questions as
below. It is the first mile, not a second way to install.

From a clone, which is the form to use when you intend to update later:

```bash
git clone https://github.com/Newqida/CMD.git command-center && cd command-center
./install.sh
```

**Run it as yourself, not through `sudo`.** The files then belong to you and `docker compose` keeps working
without root. The installer asks for `sudo` once, for one thing: a few folders must belong to uid 1001, the
unprivileged user inside the containers, and only root can hand them over. Two preparations make that
painless:

```bash
sudo usermod -aG docker "$USER"   # then log in again, so docker works without sudo
sudo -v                           # have sudo rights ready for that one chown
```

If you run the whole wizard with `sudo` it all works, but `.env` and the installation then belong to root,
and every later `docker compose` command needs `sudo` too.

## What it asks, and what it does with the answers

1. Checks the machine and names anything missing.
2. Asks what this site should read — `proxmox`, or `none` if the servers report through agents — then the
   admin login and the port, and the Proxmox address and tokens only if you said `proxmox`. Writes `.env`
   with generated secrets, mode 600.
3. Creates the data folders and three SSH keys.
4. Asks for a Prometheus address (optional) and runs auto-discovery, drafting `site.json`.
5. Takes the topology into `inventory.json` on a Proxmox site.
6. Checks the site.
7. Builds the images and starts the containers.
8. Enrols this machine into its own CMD, building the agent for this architecture on the way.

Answering `none` to the first question is a supported choice, not half an install. Sources can be added
later by filling them into `.env` and restarting.

**Where it ends up:** `/opt/command-center`, wherever you ran it from. The folder you cloned into stays as
it is — it is the source, not the installation. `CMD_HOME=/srv/cmd` puts it somewhere else; `--here` leaves
it where it is, which is what you want for development or for a second CMD beside the first.

An installation that is already there is never written over. If the target has an `.env`, the installer
stops and says where to run it from instead — that `.env` holds the secrets the database volume was created
with, and a fresh one would lock the site out of its own data.

## When it is finished

The installer prints the address, the login and the password. Then:

```bash
cd /opt/command-center
docker compose ps                  # seven containers, all up (eight with the private link)
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:48000/api/health   # 200
```

Sign in, and delete `ADMIN_PASSWORD` from `.env` — it exists only to create the first admin.

Settings → Agents should already list this machine as `reporting`: a fresh install enrols the hub into its
own CMD, with metrics, because it also installs `node_exporter` when nothing answers on `127.0.0.1:9100`.
A machine that already has an exporter is left alone.

## Updating

```bash
cd ~/command-center && git pull     # the clone, not the installation
./install.sh --update
```

The code is copied over, the images rebuilt, the site restarted. `.env`, `site.json`, `inventory.json`, the
generated keys, `data/` and both volumes are excluded from the copy, so an update cannot reach them. The
database and the metric store are not even restarted. A machine that is enrolled stays enrolled.

What an update does not do is delete a file the new version no longer ships. It writes over what is there.

## When something has gone wrong

An install that broke off half way is worth retrying from zero rather than from what the failed run left —
a container up with an old `.env`, a database volume whose password no longer matches:

```bash
scripts/reset.sh --dry-run     # say what it would remove, touch nothing
scripts/reset.sh               # containers, volumes, /opt/command-center, the agent
./install.sh                   # and again, on a machine that is as it was
```

It removes what CMD added and names what it did not: an exporter it did not install stays, Docker stays
unless you ask for it with `--docker`, and a native install's PostgreSQL is left with the commands to drop
it printed instead. It **deletes the site** — `.env`, the keys, the database volume — so on a machine in
use, copy `/opt/command-center` somewhere first.

## Next

- A server to watch: [agent-linux.md](agent-linux.md).
- Agents that should not reach the hub over the open internet: [private-link.md](private-link.md).

CMD publishes four ports and no more: `48443` for people, `48000` for servers that join (it sends people on to `48443`), `48100` for agents holding a client certificate,
and `48400/udp` for the private link when it is switched on. Everything else — the database, the metric
store, the terminal, the runner — stays inside the compose network.
