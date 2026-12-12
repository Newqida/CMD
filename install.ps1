#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Command Center on Windows: the one command, from PowerShell.

.DESCRIPTION
  CMD is seven Linux containers, so on Windows it runs inside WSL2 — and this sets that up end to end:
  WSL2 itself, a Debian in it, systemd inside that Debian, and then the ordinary installer, which installs
  Docker and CMD as it does on any Linux. Nothing about the installation is rewritten here; this script
  only prepares the Linux this machine will run CMD in, and hands over to scripts/bootstrap.sh.

  Docker Desktop is not required and not installed. It is not supported on Windows Server at all, and
  where it is already running with WSL integration the installer finds that Docker and uses it. Otherwise
  Docker Engine is installed inside the Debian, which needs systemd in WSL2 — one line in /etc/wsl.conf,
  written here.

  Windows 10 (2004+), Windows 11, Windows Server 2022 and 2025. Run it in an elevated PowerShell.

.PARAMETER Distro
  The WSL distribution to install CMD in. Created if it is not there. Default: Debian.

.PARAMETER Port
  The port CMD listens on inside WSL, and the one http://localhost:<port> reaches. Default: 48000.

.PARAMETER Ref
  A branch or tag to install instead of the latest release, for example dev.

.PARAMETER OpenToNetwork
  Also make CMD reachable from the rest of the network, not only from this machine: a portproxy rule and
  a firewall rule, both named, both printed. Off by default — WSL2's address changes at every boot, so the
  rule has to be refreshed, and this script says how.

.EXAMPLE
  .\install.ps1
.EXAMPLE
  .\install.ps1 -Distro Debian -Port 48000 -OpenToNetwork
#>
param(
  [string]$Distro = 'Debian',
  [int]$Port = 48000,
  [string]$Ref = '',
  [switch]$OpenToNetwork
)

$ErrorActionPreference = 'Stop'

function Say  { param($m) Write-Host "`n$m" -ForegroundColor White }
function Note { param($m) Write-Host "  $m" }
function Die  { param($m) Write-Host "error: $m" -ForegroundColor Red; exit 1 }

Say 'Command Center on Windows'

# ── WSL2 ──────────────────────────────────────────────────────────────────────────────────────────
# wsl.exe exists on a machine where the feature was never enabled, and answers with an error — so what is
# asked is whether it works, not whether the file is there.
$wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
if (-not $wsl) {
  Die 'WSL is not available on this Windows. Install it: wsl --install, then restart and run this again'
}

wsl.exe --status *> $null
if ($LASTEXITCODE -ne 0) {
  Note 'WSL is not set up on this machine yet. Installing it (this needs a restart afterwards).'
  wsl.exe --install --no-distribution
  Die 'WSL was installed. Restart Windows, then run this script again'
}

# Which distributions are here. wsl -l -q writes UTF-16 with a stray null in every name, which is why the
# names are cleaned rather than compared as they come out.
$installed = @(wsl.exe -l -q 2>$null | ForEach-Object { $_ -replace "`0", '' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($installed -notcontains $Distro) {
  Note "$Distro is not installed yet — installing it (a few minutes)"
  # --no-launch keeps the first-run wizard, which asks for a user name, out of a script that nobody is
  # watching. CMD needs no user inside the distribution: everything here runs as root.
  wsl.exe --install -d $Distro --no-launch
  if ($LASTEXITCODE -ne 0) {
    Note 'this Windows does not know --no-launch; installing the ordinary way (it may ask for a user name)'
    wsl.exe --install -d $Distro
  }
  if ($LASTEXITCODE -ne 0) {
    Die "could not install $Distro. See what this Windows offers: wsl --list --online"
  }
  $installed = @(wsl.exe -l -q 2>$null | ForEach-Object { $_ -replace "`0", '' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  if ($installed -notcontains $Distro) {
    Die "$Distro still is not there. Install it by hand (wsl --install -d $Distro) and run this again"
  }
}
Note "distribution: $Distro"

# Version 2, not 1: version 1 has no real kernel, and Docker does not run in it.
wsl.exe --set-version $Distro 2 *> $null
wsl.exe --set-default-version 2 *> $null

# ── systemd inside the distribution ───────────────────────────────────────────────────────────────
# Docker Engine is a service, and a service needs an init. WSL2 has supported systemd since 2022; it is
# off unless /etc/wsl.conf asks for it, and the distribution has to be restarted for it to take effect.
function InDistro { param([string]$Command) return (wsl.exe -d $Distro -u root -- bash -lc $Command) }

$hasSystemd = $false
InDistro 'test -d /run/systemd/system' *> $null
if ($LASTEXITCODE -eq 0) { $hasSystemd = $true }

if (-not $hasSystemd) {
  Note 'turning systemd on inside the distribution (/etc/wsl.conf) — it needs one restart'
  InDistro 'grep -q "^systemd=true" /etc/wsl.conf 2>/dev/null || printf "[boot]\nsystemd=true\n" >> /etc/wsl.conf' *> $null
  wsl.exe --terminate $Distro *> $null
  Start-Sleep -Seconds 3
  InDistro 'test -d /run/systemd/system' *> $null
  if ($LASTEXITCODE -ne 0) {
    Note 'systemd did not come up. The installer will still run, and it will say what it needs.'
  } else {
    Note 'systemd is up'
  }
}

# ── The installer ─────────────────────────────────────────────────────────────────────────────────
# From here on it is the same install as on any Linux: the bootstrap works out what the machine is,
# installs Docker if it has to, fetches the release and runs install.sh. The address people open is
# localhost, because WSL2 forwards it — the Linux address inside changes at every boot.
Say "Installing CMD inside $Distro"
Note 'this takes a while: Docker, then seven containers built from source'

$env:WSLENV = 'CMD_PORT/u:NEXTAUTH_URL/u:CMD_SOURCE/u:CMD_REF/u'
$env:CMD_PORT = "$Port"
$env:NEXTAUTH_URL = "http://localhost:$Port"
$env:CMD_SOURCE = 'none'
$env:CMD_REF = $Ref

InDistro 'curl -fsSL https://raw.githubusercontent.com/Newqida/CMD/main/scripts/bootstrap.sh -o /root/cmd-bootstrap.sh && bash /root/cmd-bootstrap.sh'
if ($LASTEXITCODE -ne 0) {
  Die "the installation inside $Distro did not finish. Look at it: wsl -d $Distro -u root, then cd /opt/command-center"
}

# ── Where it is ───────────────────────────────────────────────────────────────────────────────────
$password = (InDistro "sed -n 's/^ADMIN_PASSWORD=//p' /opt/command-center/.env | head -1")
$login = (InDistro "sed -n 's/^ADMIN_USERNAME=//p' /opt/command-center/.env | head -1")

Say 'CMD is up'
Note "http://localhost:$Port"
Note "login $login   password $password"
Note 'delete the ADMIN_PASSWORD line from .env after the first sign-in'
Note "the Linux it runs in: wsl -d $Distro -u root    CMD itself: /opt/command-center"

if ($OpenToNetwork) {
  # Two Windows-side rules, so that other machines can reach CMD. Kept apart from the install on purpose:
  # this opens a port on a machine that may be a laptop on somebody else's network.
  $address = (InDistro "hostname -I | awk '{print `$1}'").Trim()
  if (-not $address) { Die 'could not read the address of the distribution — the rules were not added' }
  Say 'Opening the port to the network'
  netsh interface portproxy delete v4tov4 listenport=$Port listenaddress=0.0.0.0 *> $null
  netsh interface portproxy add v4tov4 listenport=$Port listenaddress=0.0.0.0 connectport=$Port connectaddress=$address | Out-Null
  if (-not (Get-NetFirewallRule -DisplayName 'Command Center' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName 'Command Center' -Direction Inbound -Action Allow `
      -Protocol TCP -LocalPort $Port | Out-Null
  }
  Note "other machines can now reach http://$($env:COMPUTERNAME):$Port"
  Note "WSL2 takes a new address at every boot, so after a restart run: .\install.ps1 -OpenToNetwork"
  Note "to close it again: netsh interface portproxy delete v4tov4 listenport=$Port listenaddress=0.0.0.0"
  Note 'and: Remove-NetFirewallRule -DisplayName "Command Center"'
}
