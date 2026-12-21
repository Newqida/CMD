# Installing CMD, by the system you are installing on

[INSTALL.md](../../INSTALL.md) is the reference: every flag, every variable, every corner. This folder is
the other half — one page per machine you might be standing in front of, from an empty machine to a working
one, in the order you would actually do it.

Two separate questions, and they are answered on different pages:

- **The hub** is CMD itself: the web interface, the database, the store for metrics. There is one of it.
- **The agent** is what each server runs to report itself. There is one on every machine you want to see,
  including the hub's own machine.

## The hub

| The machine you have | Page | In short |
|---|---|---|
| Ordinary Linux, Docker is welcome | [hub-linux-docker.md](hub-linux-docker.md) | the usual road: seven containers, eight with the private link |
| Linux where Docker is not wanted, or an LXC container | [hub-linux-native.md](hub-linux-native.md) | the same CMD as four systemd services |
| A Proxmox VE node | [hub-proxmox.md](hub-proxmox.md) | a container of CMD's own, made by one script |
| Windows (including Windows Server) | [hub-windows.md](hub-windows.md) | WSL2 underneath, one PowerShell command |
| macOS | [hub-macos.md](hub-macos.md) | Docker Desktop or Colima |
| A virtual machine, or a cloud instance | [hub-vm-cloud.md](hub-vm-cloud.md) | cloud-init does the install at first boot |

## The agent

| The server | Page |
|---|---|
| Linux — one command, a package, or by hand | [agent-linux.md](agent-linux.md) |
| Windows Server, Windows 10/11 | [agent-windows.md](agent-windows.md) |
| macOS | [agent-macos.md](agent-macos.md) |
| Windows too old for an agent, or untouchable | [agent-windows.md](agent-windows.md#a-collector-reads-the-machines-that-cannot-report-themselves) |

And one page about the road between them:

- [private-link.md](private-link.md) — WireGuard, so the agents' port need not face the internet.

Every port CMD opens, and the journey each piece of data makes between the pieces, is kept with the rest of
the project's documentation rather than here: `repo-docs/install/ports-and-flows.md` on the maintainer's
share. The short of it is in [hub-linux-docker.md](hub-linux-docker.md) and on each agent page.

## Whichever road you took, finish the same way

An install is not done when the installer prints an address. It is done when a server has reported through
it. These four checks take a minute and have caught every serious fault we have had:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://<hub>:48000/api/health   # 200
```

1. **Sign in** at `https://<hub>:48443` (the browser warns once — [HTTPS](../../INSTALL.md#https)) with the login the installer printed, and delete `ADMIN_PASSWORD`
   from `.env` afterwards — it is only used to create the first admin.
2. **Settings → Agents** lists the hub's own machine, because a fresh install enrols it into its own CMD.
   Its state should be `reporting`.
3. **Wait for the timer, do not only test by hand.** A snapshot sent by `cmd-agent once` proves the road;
   it does not prove the schedule. On the server, `systemctl list-timers cmd-agent.timer` must show a time
   under `NEXT`. A timer that says `Trigger: n/a` will never fire again — that was a real fault, fixed in
   1.5.2, and it is worth checking after any manual change to the units.
4. **The server's page shows numbers**, not only facts. If the panels are empty, metrics are the part that
   did not arrive — see the metrics section of the agent page for your system.
