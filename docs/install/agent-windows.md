# The agent on a Windows server

The same agent, the same invitation, the tool Windows already has. The Windows machine needs no compiler and
nothing from the internet but the hub itself.

```bash
# on the CMD host
cd /opt/command-center/agent && ./build.sh amd64 windows    # dist/cmd-agent-<version>-windows-amd64.exe
```

Copy the `agent` folder over, and in PowerShell **as an administrator**:

```powershell
.\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-…
```

It installs `C:\Program Files\cmd-agent\cmd-agent.exe`, keeps the settings and this server's own token in
`C:\ProgramData\cmd-agent` — open to Administrators and SYSTEM only — sends the first snapshot and registers
the scheduled task **CMD agent**: at startup and then every hour, as SYSTEM, so no password is stored
anywhere and the serial and the disks are readable with nobody signed in.

`-Uninstall` removes all of it.

Supported: Windows Server 2012 and newer, Windows 10 and 11.

## What a Windows server reports

What the snapshot says comes from the system's own management data — CIM, and the older WMI path on anything
that has no `Get-CimInstance`: vendor, model, serial, UUID, the system's own name for itself, the physical
network cards and the disks. With smartmontools installed, disk health too.

CMD asks a Windows server for different metric names than a Linux one — `windows_cpu_time_total` instead of
`node_cpu_seconds_total`, disks labelled `volume` instead of `mountpoint`, and no load average, because
Windows has none. It picks the family from the OS the agent reports, so there is nothing to configure. A
server whose OS CMD does not recognise is read as Linux, which costs an empty panel rather than a wrong
number.

## Metrics are a separate step here

On Linux the one command sets metrics up as it goes. On Windows they need `windows_exporter` next to
vmagent, so they are asked for:

```bash
# on the CMD host, once: both binaries into dist/, checksums checked
cd /opt/command-center/agent && ./fetch-windows-metrics.sh
```

```powershell
.\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-… -Metrics push
```

That installs `windows_exporter` on `127.0.0.1:9182` and vmagent as services: the exporter is loopback only,
vmagent scrapes it and pushes remote-write to the hub with this server's own token. Nothing is opened to the
network, and the server being installed downloads nothing.

## A collector reads the machines that cannot report themselves

A Windows the agent is not built for — 2008, 2003 — or a machine nothing may be installed on at all, is read
**by another Windows at the same site**: WMI over WinRM, which is how Windows has always read Windows. That
machine is called a collector.

1. In **Settings → Agents**, create the invitation with the **collector** box ticked. The hub accepts a
   snapshot of another machine only from an agent an admin made a collector; a plain agent that tries is
   refused and the attempt is written to the audit log.
2. Install that one machine with an account that may read the others:

   ```powershell
   .\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-… -CollectUser 'DOMAIN\reader'
   ```

   The password is asked for once and kept in `C:\ProgramData\cmd-agent\collect-password`, which only
   Administrators and SYSTEM can read. With no account given, the collector uses its own machine account —
   how a domain does it.
3. List the machines to read in `C:\ProgramData\cmd-agent\targets.conf`, one per line: `host`, and
   optionally an account for that line alone.

A second scheduled task, **CMD agent collector**, then reads them on the same rhythm as its own snapshots.
`cmd-agent collect` runs it by hand.

On the machine being read, WinRM has to answer (`Enable-PSRemoting -Force`, or the domain's policy). Where
only the old DCOM path is open, the collector falls back to `Get-WmiObject`, which an untouched 2012
answers. A machine that is off or refuses is reported and skipped — the rest are still sent.

A collected machine then looks like any other server in CMD: on the map, in the server list, in the
registry's discovery, saying who reports it. It has **no token of its own** — it never calls CMD, so there
is nothing it could authenticate with. Revoke the collector and its machines simply stop being updated.

## Checking it

In PowerShell:

```powershell
Get-ScheduledTask -TaskName 'CMD agent' | Get-ScheduledTaskInfo    # LastRunTime, NextRunTime
Get-Service windows_exporter, vmagent                              # if you asked for metrics
```

`NextRunTime` is the Windows equivalent of the timer check on Linux: a task that has no next run reports
once and goes quiet.
