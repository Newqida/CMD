import type { GuideNode } from './types'

const guide: GuideNode[] = [
  {
    id: 'start', title: 'Getting started',
    md: `CMD is the control panel for a home lab: Proxmox, network, hardware, backups and documentation in one place.

**First setup, in order:**
1. **Site** — check that CMD found Proxmox, Prometheus and Loki. Anything missing is listed there with what to install.
2. **Inventory** — add a location → rack → devices. The rack view and the Infrastructure diagram are drawn from it.
3. **Settings** — language, theme, users and roles.
4. **Dashboard** — fills itself after that.

**How it fits together:**
\`\`\`
Site (site.json) ── modules, sites, networks ──► Dashboard, Network, Architecture
Inventory ── location → rack → device → interface → cable
               └─ device "monitored" + template ──► Infrastructure diagram
Prometheus / Loki ──► charts, alerts, logs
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
- **Metrics** — Prometheus targets: "down" means the exporter did not answer.
- **Logs** — the live log stream of CMD containers.`,
  },
  {
    id: 'backups', title: 'Backups',
    md: `Backups of containers and VMs (Proxmox vzdump) and CMD database dumps.

**How to read it:** at the top — a summary: last backup, number of copies and space, who has an old copy. The calendar is per day: colour = how many backups ran, red border — there was an error. Click a day for its copies.

Normally every container and VM has a copy no older than a day. **Back up now** (admin) runs a CMD database dump. Restore is manual.`,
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
    id: 'site', title: 'Site (site.json)',
    md: `The description of your installation: enabled modules, sites to check, gateway networks, your own Dashboard tiles.

At the top — what CMD found and what is missing. Below — the editor (admin). Changes apply at once.`,
  },
  {
    id: 'settings', title: 'Settings and roles',
    md: `Theme, style, palette, language (stored per user). Users and invitations, Telegram and Discord notifications.

**Agents** (admin) — the servers that report to CMD by themselves. The invitation for a new server is here too: the token is shown once, with the ready install command beside it.

**Roles:** viewer — read only; editor — edits inventory, wiki, alerts; admin — everything, including delete, power, scripts, terminal.`,
  },
  {
    id: 'faq', title: 'Things that are not obvious',
    md: `- **A device is not on Infrastructure** — "Monitored" is off or there is no template.
- **A device is red on the rack view** — it overlaps another one.
- **A server shows front and rear** — server and shelf templates are always full depth.
- **No power buttons on CT 100 and CT 140** — the gateway and CMD itself can't be switched off from here.
- **A Dashboard block disappeared** — the module is off on the Site page or Prometheus has no data.
- **"Discovered" suggests the same again** — press "Ignore", otherwise it returns.`,
  },
]

export default guide
