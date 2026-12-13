# The agent on macOS

A Mac is a server like any other here: the same binary, the same enrolment, the same snapshot — launchd in
place of systemd.

The one command works on a Mac as it does on Linux, because the bootstrap the hub serves recognises the
system it lands on:

```bash
curl -fsSL https://cmd.example.com/install | sudo sh -s -- --token cmd-enrol-…
```

By hand, with the folder copied from the hub:

```bash
# on the CMD host
cd /opt/command-center/agent
./build.sh arm64 darwin          # Apple Silicon; amd64 for an Intel Mac
./fetch-vmagent.sh arm64 darwin  # once, if you also want metrics

# on the Mac
sudo ./install-macos.sh --hub https://cmd.example.com --token cmd-enrol-…
```

## Where things land

| What | Where |
|---|---|
| binary | `/usr/local/bin/cmd-agent` |
| settings | `/usr/local/etc/cmd-agent.conf` |
| token, certificate, spool | `/usr/local/var/lib/cmd-agent/` (mode 700) |
| launchd jobs | `/Library/LaunchDaemons/com.command-center.agent[-power].plist` |
| logs | `/usr/local/var/log/cmd-agent.log` |
| a copy to re-run or remove with | `/opt/cmd-agent/` |

## What a Mac answers with

Instead of `/sys` and `dmidecode`: `sysctl -n hw.model` for the model, `ioreg` for the serial the warranty
is written against and the hardware UUID, `diskutil info -all` for the disks, `sw_vers` for the system.
SMART needs `brew install smartmontools`, as it needs the package on Linux.

## Checking it

```bash
sudo launchctl list | grep command-center     # the jobs are loaded
tail -20 /usr/local/var/log/cmd-agent.log     # what the last run said
```

And in CMD, Settings → Agents: the Mac should be `reporting`.
