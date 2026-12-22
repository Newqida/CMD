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
      { id: 'inventory-rack', title: 'Rack', md: `A rack stands in a location and is 1–48U high. Click it in the tree: the rack itself opens instead of the device list, front and rear, drawn from the templates. Click the location for its device list again.

A device can be **dragged** to another unit, and a narrow box (a mini-PC, a home router, a small switch) along its shelf: several fit in one unit. A taken place is refused.

Below is the platform **"Beside the rack"**: tower servers, PCs and everything with no position.` },
      { id: 'inventory-device', title: 'Device', md: `Main fields:
- **Name** — the caption on diagrams. **Identifier** — latin, unique (\`r610\`).
- **Template** — the model from the list: gives the front/rear drawing and height in U. No matching model — leave empty for a plain block.
- **Rack** — only the racks of the chosen location are offered.
- **Position** — the units of the rack with who stands where; only a free place of the right height can be picked. None picked: the device stands beside the rack.
- **Face** — empty for servers and shelves (full depth). "Front" — for a switch or a patch panel: something else may then stand at the back of the same unit.
- **Monitored** — the device appears on Infrastructure and Dashboard.

A tower server or a PC needs no position: it stands beside the rack.

**The columns of the table** can be reordered: drag a heading, or press Shift and an arrow on it. The order is kept in this browser.` },
      { id: 'inventory-ports', title: 'Interfaces and cables', md: `On the device card: **Interfaces** — ports (eno1, iDRAC) with MAC and IP. **Connect** — a cable between two ports.

The MAC matters: CMD recognises the device on a switch port by it.` },
      { id: 'inventory-patch', title: 'Patch panel', md: `Add a device with the role "patch panel" and a template: 24 or 48 ports, a half-width one with 12, a fibre one with 24.

Every port has two sides. **Front** — the patch cord to a switch, **rear** — the wire in the wall or the cable to a server. On the panel's card pick a port and connect each side.

CMD follows the way through the panel: a server shows not only "port 5 of the panel" but the switch port behind it.` },
      { id: 'inventory-discovery', title: 'What is recorded by itself', md: `Disks, network ports and the cables CMD sees on a switch port go into the device's card by themselves. Every record is in the journal and can be rolled back.

What CMD does not do: it deletes nothing, changes no field you corrected and leaves the cables you drew alone. A disk not seen for three days is marked removed, but only while its server is being read.

**A new device** (a server, a shelf, a switch, a UPS) is shown at the top of the page. Press "Place it" and say where it stands.` },
      { id: 'inventory-editor', title: 'Template editor', md: `**Inventory → Templates → the pencil** opens the drawing of a model.

- Select several elements with Shift and a click, or with a frame. They move together; the arrows move them precisely.
- Drag a corner to resize, with Shift to stretch.
- **Edit the dark plates** — the backing under the ports becomes an ordinary element: move it, stretch it or remove it.
- **To the middle**, **On one line**, **Opacity of the part** — for what is selected.
- Ctrl+C, Ctrl+V, Ctrl+D copy, Ctrl+Z undoes.

"Reset saved" brings the shipped drawing back.` },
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
    md: `**Alerts** — what is wrong right now. CMD compares the figures with the rules itself every 15 seconds; no Prometheus of your own is needed. While there are no rules, the list is empty even if something broke.

**To make a rule:**
- on a device page: turn the ping on and press “If unreachable”;
- here: the **Rule** button and a ready template (processor, memory, disk, “a source is silent”).

A rule has a threshold and a duration. When the condition holds longer than that, the rule fires; when it is gone, the alert leaves by itself.

**Messages to Telegram or Discord** come when the channel is set up (**Settings → Notifications**) and ticked in the rule. Otherwise the alert is seen only here.

**Events of a server** (“What happened” on its page) are history, not an alarm: a disk is gone, a cable was pulled, a new card appeared. The agent sends them, and they need no rules.

- **Metrics** — who sends figures: “down” means the source did not answer.
- **Logs** — the live log stream of CMD containers.`,
  },
  {
    id: 'backups', title: 'Backups',
    md: `Copies of containers and VMs from every Proxmox of yours, and dumps of CMD's database.

**The calendar** shows a year: a column is a week, a row is a day of the week. The fuller the square, the more copies were made; a red frame means something failed. Click a day to see its copies below. Normally every machine has a copy no older than a day.

**Own backups** are off until you turn them on. Then add a plan: machines, storage, days, time, how many copies to keep. CMD removes only copies of that same plan. Other jobs and copies are left alone.

CMD's account in Proxmox needs VM.Backup and Datastore.AllocateSpace. Nothing has to be turned on at the collector. To forbid backups from the machine itself: \`/usr/local/bin/cmd-agent backups off\`.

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
    md: `An agent is a small program on a server. It sends data to CMD by itself; CMD does not connect to the server. The agent asks the hub whether there is something to do. There are three such things: fan speed, a Proxmox backup and updating the agent itself, and a CMD administrator turns each of them on.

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
- **Switch** — an SNMP community for reading, or SNMPv3. To change ports from CMD, add a community for writing.
- **iDRAC / iLO** — a read-only user; to turn the server on and control its fans, an administrator. On old ones switch on IPMI over LAN.

Only that collector can open the password. It changes nothing on the hardware until a CMD administrator asks for it: fans in **Setup → Modules**, backups on the **Backups** page, a port on the page of the switch, power on the page of the server. To forbid it from the machine itself: \`/usr/local/bin/cmd-agent fans off\`, and likewise \`backups\`, \`ports\` and \`bmc-power\`.` },
      { id: 'agents-switch', title: 'A switch: ports and console', md: `Open the switch in **Infrastructure** and press a port in the table.

**Port settings:** its name, its VLAN, on or off, PoE. Press **Apply**: the collector passes it to the switch within seconds and CMD shows the answer. It takes a community for writing and a collector with agent 0.8.0 or newer.

The port CMD itself reaches the switch through cannot be turned off: the switch would be out of reach.

**Console** opens the command line of the switch over SSH or telnet. An administrator has it when the Terminal module is on. The login is typed in the window and kept nowhere. Choose SSH; telnet sends the password in the clear and is only for old models.

Some switches forget changes when they restart. Save them in the console, on HP with \`write memory\`.` },
      { id: 'agents-power', title: 'A server is down: turn it on from CMD', md: `When a server falls, the agent on it falls too. iDRAC / iLO is a separate computer on the board and works as long as there is power.

1. Add the iDRAC / iLO in **Settings → Sources** and say which server it sits in.
2. It has to be read by a collector **on another machine** that can reach this iDRAC.
3. The page of the server then has **Server power**: turn on, restart, turn off.

**Turn on by itself** — CMD turns the server on after 5 minutes of silence if iDRAC says it is off, at most once an hour. A server turned off in CMD stays off.

While the agent answers, iDRAC rests: CMD only checks now and then that the login works.

**If the iDRAC is visible from the internet,** allow logins in its settings only from the address of your collector (IP filtering). Nothing has to change in the network of the data centre.` },
      { id: 'agents-update', title: 'Update', md: `When the hub has a newer agent, **Settings → Agents** says so. Press **Update**: the server fetches the new version from the hub by itself, usually within a minute. The token and the settings are kept.

An agent older than 0.7.0 does not know the button yet. Update it once on the server itself, as root:

\`\`\`bash
/usr/local/bin/cmd-agent-update
\`\`\`

To forbid updates from the hub: \`/usr/local/bin/cmd-agent update off\`. To look once a day by itself: \`/usr/local/bin/cmd-agent-update --auto on\`.` },
      { id: 'agents-logic', title: 'Who tells about a server: iDRAC or the system', md: `A server may have two tellers. **iDRAC, iLO** and the like are a small computer of their own on the board: they see the hardware even when the system is off. **The agent in the system** knows what iDRAC does not: pools, containers, load.

CMD takes every figure from one of them only, so nothing is shown twice:

| What | First | When it is not there |
|---|---|---|
| temperature, fans, power | iDRAC / iLO over the network | the sensors inside the system |
| disks and their health | whoever sees the disk itself | the other one adds what is missing |
| processor, memory, pools, containers | the system | — |

**How they are read.** In one network the collector asks iDRAC over Redfish (HTTPS, port 443), old models over IPMI (UDP 623). When the server is in another network, a collector stands there, reads on the spot and sends the hub the finished figures over a protected channel. The iDRAC password and the protocol itself never leave that network. An agent on the server itself asks the controller from inside, with no login and no network.

**Why add iDRAC when there is an agent:** to see the hardware while the system is off, to see disks behind a RAID controller and to control the fans. If you need none of that, the agent is enough.` },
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

- **Hardware** — nothing to switch on: sensors, disks, shelves and switch ports appear as soon as an agent or a source answers. Beside each it says who sends it. **Fan control** is turned on here too: a list of servers, each with its own switch. A controller with no proven command has no switch.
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
- **Two cables "to the panel" instead of one** — as it should be: a patch panel port has two sides, each with its own cable.
- **A Setup step is yellow though everything works** — press “Check again”: the state is worked out when the page opens.
- **A source is “set, but not answering”** — open the address from the CMD machine with curl: most often the port is closed or the key is wrong.
- **An agent's server has no Proxmox block** — run sudo cmd-agent-setup-proxmox on that server: it makes a token for reading and guest power only and opens 8006 to the CMD tunnel alone.
- **The map is not the first screen** — the map is for CMD plus at least one agent. To show it without agents, use Settings → Modules.
- **How CMD gets an agent server's data** — the server reports by itself; CMD never connects to it. The one exception is that server's Proxmox: CMD reaches it only through the tunnel, with a token for reading and guest power only.`,
  },
]

export default guide
