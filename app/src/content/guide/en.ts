import type { GuideNode } from './types'

const guide: GuideNode[] = [
  {
    id: 'start', title: 'Getting started',
    md: `CMD is the control panel for a home lab: Proxmox, network, hardware, backups and documentation in one place.

**First setup, in order:**
1. **Site** — check that data arrives: agents, sources, the metric store. Anything missing is listed there with what to install.
2. **Inventory** — add a location → rack → devices. The rack view and the Infrastructure diagram are drawn from it.
3. **Settings** — language, theme, users and roles.
4. **Dashboard** — fills itself after that.

**How it fits together:**
\`\`\`
Site (site.json) ── modules, sites, networks ──► Dashboard, Network, Architecture
Inventory ── location → rack → device → interface → cable
               └─ device "monitored" + template ──► Infrastructure diagram
Metric store / Loki ──► charts, alerts, logs
Proxmox API ──► containers and VMs, backups
\`\`\``,
  },
  {
    id: 'inventory', title: 'Inventory',
    md: `The inventory records all hardware, like NetBox. On the left — the tree of **locations and racks**, on the right — the device table with search by name, serial, MAC and IP.

**Add in this order:** location → rack → device. Interfaces, components and cables are added on the device card.`,
    children: [
      { id: 'inventory-location', title: 'Location', md: `A place: flat, office, room. Locations can be nested (building → room) with the "Part of" field.

Example: **Bochum** (kind "room").` },
      { id: 'inventory-rack', title: 'Rack', md: `A rack stands in a location, 1–48U high. The rack icon in the tree opens the **rack view**: front and rear, devices drawn from their templates.

On the rack view you can **drag a device** to another unit. On the right is the **"Next to the rack"** platform: tower servers and PCs of this location without a rack, and rack devices without a position. Drag from the platform into the rack — the position is saved.` },
      { id: 'inventory-device', title: 'Device', md: `Main fields:
- **Name** — the caption on diagrams. **Identifier** — latin, unique (\`r610\`).
- **Template** — the model from the list: gives the front/rear drawing and height in U. No matching model — leave empty for a plain block.
- **Rack and Position, U** — the lowest unit. Easier to place by dragging.
- **Face** — empty for servers and shelves (full depth). "Front" — for a switch or patch panel.
- **Monitored** — the device appears on Infrastructure and Dashboard.
- **Serial** and **model** — "Discovered" matches found hardware by them.

Tower server or PC: set only the location, no rack — it shows on the platform next to the rack.` },
      { id: 'inventory-ports', title: 'Interfaces and cables', md: `On the device card: **Interfaces** — ports (eno1, iDRAC) with MAC and IP. **Connect** — a cable between two ports.

The MAC matters: CMD recognises the device on a switch port by it.` },
      { id: 'inventory-discovery', title: 'Discovered', md: `CMD sees disks, shelf bays, Proxmox containers and MACs on switch ports by itself. The **Discovered** tab shows what is missing from the inventory or recorded differently.

**Accept** — write it to the inventory, **Ignore** — stop suggesting it. "Automatic" mode (admin) accepts everything itself.` },
    ],
  },
  {
    id: 'infrastructure', title: 'Infrastructure',
    md: `The hardware diagram, front and rear, with live data: disks, ports, PSUs, fans. Red — was there and disappeared, grey — not connected for long. Hover any element for details.

**Where devices come from:** the inventory — with "Monitored", a template and a rack. While the inventory is empty — \`site.json → rack\`.

Below — Proxmox container and VM cards: state, IP, load, power buttons.`,
  },
  {
    id: 'dashboard', title: 'Dashboard',
    md: `Everything on one screen: node state, KPIs, load, temperature, storage, disks, gateway, sites.

One interval switch for all charts. Sections collapse. A disabled module's block is hidden — modules are switched on the **Site** page.

Your own tiles (PromQL) are added on **Site → Custom metrics**.`,
  },
  {
    id: 'network', title: 'Network',
    md: `Four tabs:
- **Flows** — who talks to whom through the gateway, traffic per network, bans.
- **Domain** — Cloudflare DNS records, site and SSL checks.
- **Firewall** — iptables rules, banlist, your own rules.
- **VPN** — ZeroTier members.

Network names come from \`site.json → gateway.zones\`.`,
  },
  {
    id: 'events', title: 'Events: alerts, metrics, logs',
    md: `- **Alerts** — what is firing now. Normally the list is empty. You can add your own PromQL rules and silences.
- **Metrics** — who sends metrics: "down" means the exporter did not answer.
- **Logs** — the live log stream of CMD containers.`,
  },
  {
    id: 'backups', title: 'Backups',
    md: `Copies of containers and VMs from every Proxmox of yours, and dumps of CMD's database.

**The calendar** shows a year: a column is a week, a row is a day of the week. The fuller the square, the more copies were made; a red frame means something failed. Click a day to see its copies below. Normally every machine has a copy no older than a day.

**Own backups** are off until you turn them on. Then add a plan: machines, storage, days, time, how many copies to keep. CMD removes only copies of that same plan. Other jobs and copies are left alone.

CMD's account in Proxmox needs VM.Backup and Datastore.AllocateSpace. If a collector reads that Proxmox, run this on it once, as root:

\`\`\`bash
cmd-agent backups on
\`\`\`

Restoring is done in Proxmox itself, as usual. **Dump the database now** (admin) saves CMD's database right away.`,
  },
  {
    id: 'knowledge', title: 'Wiki and Docs',
    md: `**Wiki** — your own markdown articles (editor) and this guide. **Docs** — files from mounted folders; read-only folders are edited in place.`,
  },
  {
    id: 'tools', title: 'Scripts and terminal',
    md: `- **Scripts** — bash and Ansible playbooks. Run (admin) in a separate container without the app's secrets, output on the page.
- **Terminal** — SSH in the browser. Machines are added on the page, each can have its own key. Session log — who, where, when.`,
  },
  {
    id: 'agents', title: 'Servers and agents',
    md: `An agent is a small program on a server. It sends data to CMD by itself; CMD does not connect to the server and sends it no commands.

**What to install:**

| What you have | How to connect it |
|---|---|
| An ordinary server, a laptop, a PC | an agent on the machine itself |
| A Proxmox, a switch, an iDRAC / iLO you would rather install nothing on | one **collector** agent in a small container; it reads the rest over the network |
| A Proxmox you may install on | an agent on the host itself: its disks and fans are seen too |`,
    children: [
      { id: 'agents-install', title: 'Install', md: `One command on the server, as root.

1. **Settings → Agents → Add a server.** Say what it is and where it stands. For a container that will read the other iron, tick "Collector".
2. Press "Get the command" and run it on the server as root:

\`\`\`bash
curl -fsSL {hub}/install | sh -s -- --token cmd-enrol-…
\`\`\`

3. The installer ends with **DONE** and what is running. The server shows up in Infrastructure at once.

A bare Debian has no curl: \`apt install curl\`.

**What happens inside.** The server fetches the agent from the hub, trades the invitation for its own token and certificate, brings up the private link (WireGuard) and sends the first snapshot. After that a snapshot goes out every hour, and figures every 5 seconds.` },
      { id: 'agents-collector', title: 'Proxmox, a switch and iDRAC over the network', md: `One collector a site is enough. Once it is installed, open **Settings → Sources → Add a source** and enter an address, a user and a password.

- **Proxmox** — a user with the PVEAuditor role.
- **Switch** — an SNMP community for reading, or SNMPv3.
- **iDRAC / iLO** — a read-only user; on old ones switch on IPMI over LAN.

Only that collector can open the password. By itself it changes nothing on the iron. Two things can be allowed apart, by a command as root on the collector: \`cmd-agent fans on\` — fan speed, \`cmd-agent backups on\` — Proxmox backups.` },
      { id: 'agents-update', title: 'Update', md: `When the hub has a newer agent, **Settings → Agents** says so. On the server, as root:

\`\`\`bash
/usr/local/bin/cmd-agent-update
\`\`\`

The token and the settings are kept. To look once a day by itself: \`/usr/local/bin/cmd-agent-update --auto on\`. It is off by default: with it, the hub decides what runs on the server as root.` },
      { id: 'agents-repair', title: 'Repair the connection or change the hub', md: `Get a new command in **Settings → Agents** and run it again on the same server. The settings stay, and the enrolment is redone if the hub is another one or the server was revoked.` },
      { id: 'agents-remove', title: 'Remove', md: `One command takes off everything CMD installed. On the server, as root:

\`\`\`bash
/opt/cmd-agent/install.sh --uninstall
\`\`\`

Everything CMD installed goes: the agent, the metrics, the sensors, the private link, the terminal's key. Monitoring that was there before CMD stays.

Then revoke the server in **Settings → Agents**.` },
    ],
  },
  {
    id: 'setup', title: 'Setting up the site',
    md: `**Setup → Site** walks you through five steps. The overview marks each step: a green tick — done, a yellow circle — something is left, a red cross — something is set but does not work.

Nothing has to be done at once: CMD works with a Proxmox alone. Every next step adds blocks and diagrams.

Changes are stored in the database on top of \`site.json\` and apply at once — no restart. "Restore from file" undoes a section's edits.`,
    children: [
      { id: 'setup-sources', title: '1. Data sources', md: `**Proxmox API** — containers and VMs, power, backups, tasks. Without it CMD knows next to nothing.

**VictoriaMetrics** — the metric store, installed with CMD: CPU, memory, disk and network charts and the alerts. A Prometheus of your own can stand in for it.

**Loki** — logs. **Alertmanager** — where fired alerts go.

Addresses are set at the foot of the site’s page. "Set, but not answering" means a wrong address, a closed port or a wrong key — open the address from the CMD machine (\`curl\`) to see the error.` },
      { id: 'setup-modules', title: '2. Modules', md: `A module is something CMD can show or do. They stand in four groups:

- **Hardware** — nothing to switch on: sensors, disks, shelves and switch ports appear as soon as an agent or a source answers. Beside each it says who sends it.
- **Network and sites** — measured on the gateway. Open "How to get its data" for the command.
- **Outside services** — Cloudflare and ZeroTier, they need keys.
- **Actions** — terminal, scripts, firewall. Off by default: here CMD changes things on servers.` },
      { id: 'setup-hardware', title: '3. Hardware on the diagram', md: `For a server, shelf or switch to be drawn with its disks, ports and fans it needs a **template** (model) and a **label in the metrics**.

1. Press "Add" and pick a template — say "Dell PowerEdge R630".
2. In **instance** put the server's name in the metric store (as in \`node_uname_info\`).
3. For a disk shelf name the server slot holding the external SAS controller — the cable is drawn from it.

A red card — no template; a yellow one — template found, but no data for that label: check instance.` },
      { id: 'setup-network', title: '4. Network', md: `**Network devices** — router, access points, NAS: name, IP and MAC. By MAC, switch ports and addresses in flows get names.

**Gateway** — when a container or VM is the router: its number, addresses in the networks and SSH for the Firewall tab.

**Sites** — public domain → container/VM and port; the Architecture page is built from them.

**Port names** — your own labels for ports in flow tables (say 8123 → Home Assistant).` },
      { id: 'setup-extras', title: '5. Extras', md: `**Electricity** — price per kWh; the Power card then counts money, not only kWh.

**Your own tiles** — a Dashboard tile from any PromQL query: title, query, unit and the yellow and red thresholds.

**Service containers and VMs** — where the metric store, Grafana and CMD itself live; used for links and the diagram.` },
    ],
  },
  {
    id: 'settings', title: 'Settings and roles',
    md: `Theme, style, palette, language (stored per user). Users and invitations, Telegram and Discord notifications.

**Agents** (admin) — the servers that report to CMD by themselves. More in [Servers and agents](#agents).

**Roles:** viewer — read only; editor — edits inventory, wiki, alerts; admin — everything, including delete, power, scripts, terminal.`,
  },
  {
    id: 'faq', title: 'Things that are not obvious',
    md: `- **A device is not on Infrastructure** — "Monitored" is off or there is no template.
- **A device is red on the rack view** — it overlaps another one.
- **A server shows front and rear** — server and shelf templates are always full depth.
- **No power buttons on CT 100 and CT 140** — the gateway and CMD itself can't be switched off from here.
- **A Dashboard block disappeared** — the module is off on the Site page or the metric store has no data.
- **"Discovered" suggests the same again** — press "Ignore", otherwise it returns.
- **A Setup step is yellow though everything works** — press “Check again”: the state is worked out when the page opens.
- **A source is “set, but not answering”** — open the address from the CMD machine with curl: most often the port is closed or the key is wrong.
- **An agent's server has no Proxmox block** — run sudo cmd-agent-setup-proxmox on that server: it makes a token for reading and guest power only and opens 8006 to the CMD tunnel alone.
- **The map is not the first screen** — the map is for CMD plus at least one agent. To show it without agents, use Settings → Modules.
- **How CMD gets an agent server's data** — the server reports by itself; CMD never connects to it. The one exception is that server's Proxmox: CMD reaches it only through the tunnel, with a token for reading and guest power only.`,
  },
]

export default guide
