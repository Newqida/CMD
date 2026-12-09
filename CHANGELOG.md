# Changelog

## 1.4.0 — 2026-12-09

**Windows, and sites that look after themselves.**

- **The agent runs on Windows.** One source tree, the platform differs only in where the data is read from:
  on Windows it is the system's own management data (CIM, and the older WMI path on anything without
  `Get-CimInstance`) — vendor, model, serial, UUID, the physical cards, the disks, and SMART health when
  smartmontools is installed. `install.ps1` does what `install.sh` does: the binary from `dist\`, settings in
  ProgramData open to Administrators and SYSTEM only, the invitation exchanged for this server's own token,
  the first snapshot, and the scheduled task **CMD agent** as SYSTEM. A scheduled task rather than a service
  because the binary stays standard library only. Metrics on Windows are still a separate step
  (`windows_exporter` next to vmagent); inventory works as it does on Linux.
- **A collector: one machine reports the rest of its site.** A Windows the agent is not built for, a box
  nothing may be installed on, a BMC, a switch, a UPS, a PDU. The invitation is created as a collector one —
  only such an agent may speak about another machine, and any other that tries is refused and written to the
  audit log. A Windows machine is read over WMI/WinRM, a BMC over Redfish, and a switch, a UPS or a PDU over
  SNMP (v2c, three questions, written on the standard library). Machines arrive as servers with their own
  snapshots; the boxes arrive as proposals in the registry — a device to record, never a record written
  behind anybody's back. A collected machine has no token of its own: it never calls CMD.
- **The map answers "is everything alright" without zooming.** A summary per site — how many servers, how
  many reporting, how many quiet, how many collected, when anything there was last heard from — and a
  switcher that narrows the map to one site. A site none of whose servers has reported says so once, plainly,
  with when it was last heard from, instead of repeating the same warning on every card.
- **A client above the site**, for a CMD that looks after somebody else's sites. Optional: your own iron has
  nobody to name. Deleting a client leaves its sites standing — a client is a label, and losing a label must
  not take the iron with it.
- **A site may have its own Proxmox**, read through its connection, read-only: its page lists that platform's
  machines. The installation's own platform still comes from `.env` — the dashboard and the power buttons
  depend on that path, and rebuilding it per site would risk what works for the sake of what does not.
- **`site.json` describes one site** — the one CMD was installed for. Every other site is described in the
  database. The default site's connections gained **from files**, which takes the addresses the installation
  already has and stores them as connections; it never overwrites, so pressing it twice changes nothing.
- **Fixed: the menu no longer flashes items of modules that are off.** It was built from "everything until
  /api/inventory answers"; now its contents come from the server, so the first frame is already right. The
  same fix for the module tiles and the network tabs.
- **Fixed: "Hardware" said the rack was empty when the collector had simply not answered.** Three different
  things — still arriving, could not be read, nothing to draw — are now said as three different things.

## 1.3.1 — 2026-12-09

- **A site's connection is now the address CMD actually reads from.** Prometheus, Loki and Alertmanager are
  taken from the connection stored for the site, with `.env` and `site.json` behind it; the change applies
  within half a minute without a restart, and deleting the connection hands the address back to `.env`. A user
  and a password are sent as basic auth, a single token as a bearer token. A site whose Prometheus exists only
  as a connection now counts as configured, so its collectors run instead of standing by.
- **An invitation belongs to a site.** When CMD looks after more than one, the invitation for a new server
  says which site it is for, and a server that enrols with it lands there instead of in the default site.
  Older invitations carry no site and still mean the default one. A server can be moved to another site from
  its own page; an admin limited to some sites may only move servers between the sites they control.
- Only the kinds that are really read are offered when adding a connection. A site's own Proxmox needs the
  per-site collector and is not offered until it exists, so nobody stores an address nothing uses.
- The link on a server's page leads to the map, not to the servers list that 1.2.1 removed.

## 1.3.0 — 2026-12-09

**One CMD can now look after more than one object.** Each object is a **site**: your own home lab, a
customer's office, a floor in a data centre. Inside a site there are locations (a room, a rack, a city), and
in them the machines. The installation as a whole is not a site any more — it is just CMD, and the page that
describes the machine CMD runs on is now called **Installation**.

An installation that already exists keeps one site, made for it by the migration, and everything with no site
of its own belongs to it. Nothing has to be rearranged: the second site is what makes any of this visible.

- **Sites** — Settings → Sites. A name people will recognise, a short latin name made for you, and for each
  site the servers and devices counted. The site CMD was installed for cannot be deleted, and a site with
  machines in it has to be emptied first.
- **Where a site's data comes from.** A site with agents needs nothing: the agent reports by itself. A site
  with its own Proxmox, Prometheus, Loki or Alertmanager gets them as connections, one row per site instead of
  one set of variables for the whole installation. The address is kept as typed; a token or a password is
  sealed with AES-256-GCM (`CMD_SECRET_KEY`, written by the installer) and never travels back to a browser.
  **Check** asks an address whether it answers, so an empty chart is not a mystery.
- **Access finer than a role.** Settings → Access now hands out a whole site or a single device, and says
  separately whether the person may change things or only look at them. Nobody with no entries is limited, so
  a single-site installation works exactly as before. Entries beat the role, on purpose: a new admin can be
  given one site to run and nothing else — and an admin limited that way can no longer widen their own access,
  see another site's addresses, or hand themselves more. The limits are applied on the server, to the
  equipment registry, the server list and the map alike.
- **The first screen is the map.** The sites, the locations in them and the machines in those, zoomable and
  draggable. The machine CMD itself runs on is a card there like any other, and opening it opens the dashboard
  it always had (now at `/platform`). The site line appears only when there is more than one site.
- **SMART for more than one server.** Disks were keyed by device name alone, so `/dev/sda` of one server and
  `/dev/sda` of another were silently the same disk. Each one now carries the server it belongs to.

## 1.2.1 — 2026-12-09

Found by installing 1.2.0 from scratch and enrolling a real server.

- **A server's page shows the iron, not only the figures.** The chassis in the heading, the drives with model,
  serial, size and SMART state, the network cards with their MAC and link — all of it was already arriving in
  the agent's snapshot and was simply not drawn. Temperatures, fans, power and the guest list appear when the
  server scrapes ipmi_exporter or pve_exporter itself; nobody scraping them means no empty frames.
- **A discovered device arrives with a drawing.** The template is matched by vendor and model, allowing for
  "Dell Inc." against "Dell" and for variants in brackets; where a model has several variants the proposal says
  which one it picked, so it can be changed before it is accepted.
- **The hardware diagram no longer spins for ever** on a site that has no rack described: it says what to add.
- **Both menus no longer flash on every reload.** The theme is a personal setting that arrives after the page,
  and until it did, neither the side menu nor the top menu was hidden.
- **On a hub there is no "Dashboard" item** that would point at the servers screen: the servers item owns the
  first screen and is highlighted there.

## 1.2.0 — 2026-12-09

**A site that is not built around one Proxmox host finally has a first screen of its own.** Where CMD was
installed without a virtualisation platform, signing in used to land on a dashboard about a node that does not
exist. It now opens **Servers**: the servers that report through an agent, grouped by the location they are in,
each one a click away from its own page — what it is, what it reports now, its filesystems and its last day in
CPU and memory. A single location is not given a screen of its own; the menu has the list either way.

**A server has a name and a place.** An admin names a server on its page ("Dell R630 Ostrava") and that name is
what CMD shows everywhere; the hostname stays on the server's own page, where it is needed when something does
not add up. The location comes from the invitation the server enrolled with and can be changed or moved later.

**An enrolled server becomes equipment.** Its snapshot — chassis, disks with serials, interfaces — was reaching
the hub and stopping there, because discovery skips anything whose device is not in the registry. The server is
now proposed as the device itself, so its disks and interfaces have something to belong to.

**Modules now cover what CMD does, not only what it reads.** Scripts, Terminal, Firewall and Security are
modules like the rest, and they are off until a site asks for them: watching is what a fresh install does.
A module that is off answers 404 and its pages are gone from the menu — switching a feature off is not the same
as hiding a button. Settings → Modules shows what this site has on.

**Host power is plain again.** The site-specific shutdown script is gone, and with it `SHUTDOWN_CMD`; an admin
can power the host off or restart it through systemd, which stops services and guests properly. The host allows
it with `POWER_CONTROL=yes`, and the confirmation phrase names which of the two is about to happen.

**Coming back where you left off** now follows the person, not the browser: the last page is kept in their own
settings as well as locally.

**Documentation:** how to remove a site (and why `sudo` is not optional), what to do when the agent folder
arrives without its executable bit, the missing "Install without questions" section the installer already
pointed at, and `docs/ru/INSTALL.md` rewritten for the product as it is now.

## 1.1.6 — 2026-12-09

**A site with nothing connected yet stops reporting itself as broken.** A collector now says whether the source it
reads is set up at all: without an Alertmanager address the alerts collector is not polled instead of failing every
15 seconds, and the KPI collector answers "no data" instead of failing when nobody has sent host metrics yet. A
query that really fails still fails, loudly. So a fresh install reports `ok` rather than `degraded` on an
installation where nothing is wrong.

**A collector that is switched off no longer looks like data.** The registry writes `{ disabled: true }` for a
module that is off, and that marker used to reach the tiles as their data — the same shape of bug that blanked
the dashboard in 1.1.5. It is now reported as "no data" plus a flag of its own.

**Empty blocks say what they are waiting for.** The node card on a site with no virtualisation platform says so,
instead of "Proxmox host status unavailable". The storage block says storage is read from a platform and none is
connected, instead of loading forever. An empty machine list says there are no machines yet, instead of blaming
filters nobody set. All three in ru / en / pl.

## 1.1.5 — 2026-12-09

**A fresh site's dashboard no longer goes blank.** On a site with no metrics yet the KPI collector fails — by
design, so that CPU 0 % is never shown as a fact. A collector that has never once succeeded leaves
`data: { error }` in the store, and the hook handed that object to the tiles as if it were data: truthy, so the
CPU tile walked into `data.cpu.toFixed(1)`, React unmounted the whole tree and the browser showed its own crash
page. Which means every single fresh install opened on a blank screen. An entry that carries an error now carries
no data, exactly as the hook already claimed, and the KPI tiles show a dash unless the number is a real finite
number.

**The site has its own error page and its own 404.** A page that throws used to take the document with it, with
nothing to read and nowhere to go. Now the frame stays, the message is centred — icon, what happened, "Try again"
and "To the dashboard" — and it is translated into all three languages. An address that matches nothing gets the
same treatment instead of the bare Next.js default.

## 1.1.4 — 2026-12-09

**The fresh-install check in CI runs for the first time.** The job that installs CMD on a clean machine and signs
in to it had failed on every single run since the day it was written: it handed the answers to `sudo -E`, and the
runners now carry sudo-rs, which does not support `-E` and only mentions it in one line of output. The answers
never arrived, the installer asked its questions with nobody there, and it died on step 2. The job passes them
with `sudo env` now.

**The installer says when there is nobody to answer.** A run whose input ends — a pipeline, a CI job, sudo
without the environment — used to stop at the first question with no explanation. It now names what it was
asking and tells you to run it in a terminal or to set `CMD_NONINTERACTIVE=1`.

**main is moved by GitHub, not by the release script.** `scripts/publish.sh` publishes `dev` and the tag; the new
«Promote to main» workflow fast-forwards `main` to that commit only once CI on it is green, the fresh install
included. Until then main keeps pointing at the last release that passed.

## 1.1.3 — 2026-12-09

**An install that breaks off keeps nothing.** If the wizard stops on an error, or you press Ctrl-C in the middle of
the questions, the files that run had written are removed again — `.env`, `site.json`, `inventory.json` and the
compose override, and only the ones that run created. Half-given answers used to stay behind and the next run
skipped straight past them with ".env already exists". Files that were there before are never touched, and from
the moment the containers start everything stays: by then the secrets in `.env` are the ones the database volume
was created with, and throwing them away would leave a database nobody can open.

## 1.1.2 — 2026-12-09

**The install on a laptop, found by running it.** Three folders the containers write to were handed to uid 1001
and then had their mode changed by the installing user, who no longer owned them — so a normal user's install
stopped on step 3 with `chmod: changing permissions of 'data/ssh': Operation not permitted`. Mode and owner now
both go through `sudo`, and a repeated install no longer trips over folders that already belong to uid 1001.

**The folders the containers write to.** `data/backups` and the writable wiki folder `data/docs/notes` were left
to whoever ran the installer, so on a fresh site the Backup button and the wiki editor could not write at all.
They are given to uid 1001 along with `data/ssh` and `data/templates`.

## 1.1.1 — 2026-12-09

**Installing without root.** The wizard used to hand three folders to the user inside the containers with a plain
`chown`, so for anyone who was not root it stopped on step 3 with "Operation not permitted" — which is every laptop
and every WSL install. Now CMD is installed as yourself and `sudo` is asked for that one `chown`; if the Docker daemon
does not answer, the first step says so and names the `docker` group, instead of letting the wizard run to the end and
fail at the build.

**The metrics the agents send are read.** A site with no Prometheus of its own now reads CMD's own store — the
installer writes `http://victoria:8428` into `site.json`, the address where the agents' `vmagent` pushes. Until now
that data arrived and nothing displayed it. `./install.sh --check` understands that store too: it asks it through a
container, because the name only resolves inside the compose network, and says whether any server is sending yet.

**Documentation.** `INSTALL.md`: who runs the installer and why `sudo` is needed; Windows and macOS, with Docker
Desktop on WSL2, the clone in the WSL home and `localhost` as the address; building the agent on the hub and copying
it to a server that has neither Go nor Docker; seven ways to give the hub an address its servers can reach, from a
name on an existing reverse proxy to WireGuard and a reverse SSH tunnel; where the charts read from, and why several
servers reporting through agents cannot yet be told apart on them.

## 1.1.0 — 2026-12-08

**Servers report themselves (Agents).** One static binary enrols with a one-time token, gets its own per-server token
and sends host snapshots; the hub stores only the hash of a token and can revoke a single agent. `agent/install.sh`
sets up `vmagent` beside the agent and shares one token file with it, so metrics go to VictoriaMetrics through
remote-write; the hub stamps the agent and host labels itself, so an agent cannot claim to be another one. New Agents
page: enrol, see what reported and when, revoke.

**Install on any system.** A virtualisation platform is now a source, not a requirement: `CMD_SOURCE` is `proxmox` or
`none`, and with `none` the installer asks nothing about a hypervisor — servers and devices attach themselves through
the agent. CMD itself needs only a machine with Docker; host-level features stay marked as Linux-only.

**Equipment drawings.** Device templates drawn after vendor stencils for Dell and HPE rack models, towers, switches
and routers, and blade chassis with editable blades; template gallery and editor, panel elements with PSU fans, SAS
IN/OUT, LEDs and nameplates; devices drawn from their templates with live state, and racks labelled by port.

**Monitoring and interface.** ICMP checks and alerts from the device page, alerts grouped by topic, Tailwind 4, field
hints, Wiki guide, backups page, copy and paste in the terminal, a phone layout, and viewers shown only what they may
do.

**Network.** Visitor globe and map tab on Domain, ZeroTier invites, firewall events.

**Security.** Findings of two audits fixed; the docker proxy moved to its own network, PromQL checks bounded, example
values in hints carry no site data.

**For contributors.** `scripts/preflight.sh` runs everything GitHub Actions runs, against the committed tree, before a
push; a pre-push hook calls it. `main` is the last release, `dev` is what comes next. `README.ru.md` is the Russian
README; `CONTRIBUTING.md` explains how this repository is published and how a patch reaches it.

## 1.0.0 — 2026-10-19

First release.

**Equipment registry (Inventory).** Locations (nested), racks, devices with serial and asset tag, interfaces (MAC, IP),
components (disks by bay, PSUs, cards) and cables. Journal of every change with rollback, CSV export and import,
read-only import from NetBox, first fill from `site.json`. Discovery of disks (enclosure bays, Proxmox), interfaces
(host snapshots) and cables (switch FDB), applied automatically or offered for review. Rack view by U. Once it has
monitored devices, the registry draws the rack diagram and labels switch ports.

**Security.** Sessions re-checked against the database (deleted or demoted users lose access at once, a password
change ends other sessions); cross-origin requests and WebSocket handshakes refused; security headers (CSP, HSTS over
HTTPS, frame and content-type protection); admin scripts and Ansible run in `cc-runner` without the app's secrets;
the terminal reads container logs through a read-only docker-socket-proxy; SSH host keys remembered and checked;
Proxmox TLS verified with the cluster CA; all containers without extra kernel capabilities.

**Platform.** Next.js 16, React 19, Node 24; modules as folders; ZeroTier members from the Central API; a key per
terminal machine; host snapshot module `deploy/host/cmd-sync/`.

See `INSTALL.md` for setup.
