<#
.SYNOPSIS
  Installs the CMD agent on Windows: the binary, its settings, this server's own token and a scheduled task
  that sends a snapshot every hour.

.DESCRIPTION
  The same shape as install.sh on Linux, in the tool Windows already has. Nothing is downloaded: the binary
  comes from dist\, built by build.sh on the CMD host, so the machine being installed needs no compiler, no
  Go and no internet beyond the hub itself.

  Run it again and it changes nothing unless -Force is given.

  A scheduled task is used rather than a Windows service on purpose: a service needs a dependency compiled
  into the binary, and the agent is deliberately standard library only — the same reason the Linux side uses
  a systemd timer instead of a daemon.

  Metrics too, with -Metrics push: windows_exporter reads this machine the way node_exporter reads a Linux
  one, and vmagent scrapes it on 127.0.0.1 and pushes Prometheus remote-write into CMD. Both come from
  dist\ as well (fetch-windows-metrics.sh on the CMD host puts them there), so this machine still needs
  nothing from the internet. Without them the agent's own snapshots — what this server is, its disks, its
  cards — work exactly as before; there are simply no graphs.

.EXAMPLE
  .\install.ps1 -Hub https://cmd.example.com -Token cmd-enrol-0123...

.EXAMPLE
  .\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  # the hub address, https://cmd.example.com
  [string]$Hub,
  # the one-time invitation an admin creates in CMD: Settings -> Agents
  [string]$Token,
  # bind this server to a registry device straight away
  [string]$Device = '',
  # how often a snapshot is sent, in seconds; the scheduler will not repeat faster than a minute
  [ValidateRange(60, 86400)]
  [int]$IntervalSeconds = 3600,
  # accept a hub certificate that cannot be verified (self-signed, internal address)
  [switch]$Insecure,
  # the account that may read the other machines of this site (a collector); its password is asked for once
  # and kept in a file only Administrators and SYSTEM can read
  [string]$CollectUser = '',
  # How this server's metrics reach CMD:
  #   push — windows_exporter plus vmagent as services here, pushing remote-write to the hub (needs both
  #          binaries in dist\)
  #   none — inventory only, the default, which is what every Windows agent did before
  [ValidateSet('push', 'none')]
  [string]$Metrics = 'none',
  # overwrite the settings file and enrol again
  [switch]$Force,
  # remove the task, the binary and the data folder
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$TaskName        = 'CMD agent'
$CollectTaskName = 'CMD agent collector'
$DisksTaskName   = 'CMD agent disks'
$ExporterService = 'cmd-windows-exporter'
$VmagentService  = 'cmd-vmagent'
$InstallDir = Join-Path $env:ProgramFiles 'cmd-agent'
$DataDir    = Join-Path $env:ProgramData  'cmd-agent'
$Exe        = Join-Path $InstallDir 'cmd-agent.exe'
$Conf       = Join-Path $DataDir 'cmd-agent.conf'
$TokenFile  = Join-Path $DataDir 'token'
$Targets    = Join-Path $DataDir 'targets.conf'
$Password   = Join-Path $DataDir 'collect-password'
$ExporterExe = Join-Path $InstallDir 'windows_exporter.exe'
$VmagentExe  = Join-Path $InstallDir 'vmagent.exe'
$ScrapeConf  = Join-Path $DataDir 'vmagent-scrape.yml'
$VmagentData = Join-Path $DataDir 'vmagent'

function Assert-Admin {
  $me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Administrator rights are required: open PowerShell as an administrator and run this again.'
  }
}

function Remove-Agent {
  foreach ($svc in @($VmagentService, $ExporterService)) {
    if (Get-Service -Name $svc -ErrorAction SilentlyContinue) {
      Stop-Service -Name $svc -Force -ErrorAction SilentlyContinue
      # sc.exe, not Remove-Service: that cmdlet only exists from PowerShell 6, and 2012 R2 ships 4
      & sc.exe delete $svc | Out-Null
      Write-Host "removed the service '$svc'"
    }
  }
  foreach ($name in @($TaskName, $CollectTaskName, $DisksTaskName)) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskName $name -Confirm:$false
      Write-Host "removed the scheduled task '$name'"
    }
  }
  foreach ($path in @($InstallDir, $DataDir)) {
    if (Test-Path $path) {
      Remove-Item -Recurse -Force $path
      Write-Host "removed $path"
    }
  }
  Write-Host 'the agent is gone from this machine; revoke the server in CMD as well (Settings -> Agents)'
}

# Only administrators and the system itself may read the folder: this server's own token lives there, and a
# token is enough to report as this server.
function Protect-DataDir {
  $acl = Get-Acl $DataDir
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($rule in $acl.Access) { [void]$acl.RemoveAccessRule($rule) }
  foreach ($who in @('BUILTIN\Administrators', 'NT AUTHORITY\SYSTEM')) {
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      $who, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
  }
  Set-Acl -Path $DataDir -AclObject $acl
}

function Find-Binary {
  # $PSScriptRoot, not $MyInvocation: inside a function the latter describes the function, not the script
  $dist = Join-Path (Join-Path $PSScriptRoot 'dist') 'cmd-agent-*-windows-amd64.exe'
  $found = Get-ChildItem -Path $dist -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
  if (-not $found) {
    throw "no Windows binary in dist\ — on the CMD host run: ./build.sh amd64 windows, then copy the agent folder over"
  }
  return $found.FullName
}

Assert-Admin

if ($Uninstall) { Remove-Agent; return }

if (-not $Hub) { throw '-Hub is required, e.g. -Hub https://cmd.example.com' }
if ($Hub -notmatch '^https?://') { throw "-Hub must start with http:// or https:// (got '$Hub')" }

$binary = Find-Binary
New-Item -ItemType Directory -Force -Path $InstallDir, $DataDir | Out-Null
Protect-DataDir
Copy-Item -Path $binary -Destination $Exe -Force
Write-Host "installed $Exe ($(& $Exe version))"

if ((Test-Path $Conf) -and -not $Force) {
  Write-Host "$Conf already exists - left alone (-Force overwrites it)"
} else {
  @(
    '# CMD agent. The hub address and how often a snapshot is sent.',
    "CMD_HUB_URL=$Hub",
    "CMD_AGENT_DEVICE=$Device",
    "CMD_AGENT_INTERVAL=$IntervalSeconds",
    "CMD_AGENT_SPOOL=$(Join-Path $DataDir 'spool')",
    "CMD_AGENT_TOKEN_FILE=$TokenFile",
    '# 1 - accept a hub certificate that cannot be verified (a self-signed one on an internal address)',
    "CMD_AGENT_INSECURE=$(if ($Insecure) { '1' } else { '0' })",
    '# The collector: machines of this site that cannot report themselves, one per line in targets.conf.',
    '# Empty user = the collector own machine account, which is how a domain does it.',
    "CMD_COLLECT_TARGETS=$Targets",
    "CMD_COLLECT_USER=$CollectUser",
    "CMD_COLLECT_PASSWORD_FILE=$Password"
  ) | Set-Content -Path $Conf -Encoding ASCII
  Write-Host "wrote $Conf"
}

$enrolled = (Test-Path $TokenFile) -and ((Get-Item $TokenFile).Length -gt 0)
if ($enrolled -and -not $Force) {
  Write-Host 'this server is already enrolled - left alone (-Force enrols it again)'
} elseif ($Token) {
  & $Exe enrol --token $Token
  if ($LASTEXITCODE -ne 0) { throw 'enrolment failed - check the invitation and the hub address' }
} else {
  Write-Warning 'no -Token given, so the server is not enrolled yet; enrol it with:'
  Write-Warning "  & '$Exe' enrol --token cmd-enrol-..."
}

if ((Test-Path $TokenFile) -and ((Get-Item $TokenFile).Length -gt 0)) {
  & $Exe once
  if ($LASTEXITCODE -eq 0) { Write-Host 'first snapshot sent' }
}

# The task runs as SYSTEM: the serial and the disks are readable without a signed-in user, and nothing has
# to be stored about anybody's password. At boot and then every hour, the same rhythm as the Linux timer.
$action    = New-ScheduledTaskAction -Execute $Exe -Argument 'once'
$atStartup = New-ScheduledTaskTrigger -AtStartup
# the duration is given explicitly: without it, Windows Server 2012 runs such a trigger once and stops
$hourly    = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) `
               -RepetitionInterval (New-TimeSpan -Seconds $IntervalSeconds) `
               -RepetitionDuration (New-TimeSpan -Days 3650)
$principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -RunLevel Highest
$settings  = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
               -ExecutionTimeLimit (New-TimeSpan -Minutes 10)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($atStartup, $hourly) `
  -Principal $principal -Settings $settings -Description 'Tells the CMD hub what this server is (report-only).' `
  -Force | Out-Null
Write-Host "scheduled task '$TaskName' registered: a snapshot at startup and every $IntervalSeconds seconds"

# The disks: health, temperature, hours and wear, every two minutes. Windows tells them of its own disks with nothing
# installed; those behind a RAID controller need the controller's own tool (perccli64 or storcli64, ssacli) on this
# machine, or its iDRAC / iLO added to CMD as a source.
$disksAction = New-ScheduledTaskAction -Execute $Exe -Argument 'disks'
$disksEvery  = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
                 -RepetitionInterval (New-TimeSpan -Minutes 2) `
                 -RepetitionDuration (New-TimeSpan -Days 3650)
Register-ScheduledTask -TaskName $DisksTaskName -Action $disksAction -Trigger $disksEvery `
  -Principal $principal -Settings $settings -Description 'Tells the CMD hub how the disks are (report-only).' `
  -Force | Out-Null
Write-Host "scheduled task '$DisksTaskName' registered: the disks every 2 minutes"

# ---------------------------------------------------------------------------------------------------
# The collector, when an account was given: this machine then also reports the machines of its site that
# cannot report themselves (an old Windows over WMI). The hub accepts those snapshots only if an admin
# created the invitation as a collector one.
# ---------------------------------------------------------------------------------------------------
if ($CollectUser) {
  if (-not (Test-Path $Targets)) {
    @(
      '# Machines of this site that cannot report themselves - one per line.',
      '#   srv-old-01',
      '#   10.0.0.50          DOMAIN\reader      # an account for this machine alone',
      '# Everything after a # is a comment. No account on the line = CMD_COLLECT_USER from the settings.'
    ) | Set-Content -Path $Targets -Encoding ASCII
    Write-Host "wrote $Targets - put the machines to read in it"
  }

  if ((Test-Path $Password) -and -not $Force) {
    Write-Host "the password for $CollectUser is already stored - left alone (-Force asks again)"
  } else {
    $secure = Read-Host -AsSecureString "password for $CollectUser (stored in $Password, readable by Administrators and SYSTEM only)"
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
      [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
    # no newline: the agent takes the file as the password, and a stray newline would be part of it
    [IO.File]::WriteAllText($Password, $plain)
    $plain = $null
    Write-Host "stored the password in $Password"
  }

  $collectAction = New-ScheduledTaskAction -Execute $Exe -Argument 'collect'
  $collectEvery  = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(10) `
                     -RepetitionInterval (New-TimeSpan -Seconds $IntervalSeconds) `
                     -RepetitionDuration (New-TimeSpan -Days 3650)
  Register-ScheduledTask -TaskName $CollectTaskName -Action $collectAction -Trigger $collectEvery `
    -Principal $principal -Settings $settings `
    -Description 'Reports the machines of this site that cannot report themselves (report-only).' `
    -Force | Out-Null
  Write-Host "scheduled task '$CollectTaskName' registered: the machines in targets.conf every $IntervalSeconds seconds"
  Write-Host "check it now with: & '$Exe' collect"
}

# ---------------------------------------------------------------------------------------------------
# Metrics: windows_exporter plus vmagent, both as services under the local system account.
#
# The shape is the Linux one (install.sh): the exporter listens on 127.0.0.1 only, vmagent scrapes it there
# and pushes remote-write to the hub with this server's own token as the bearer. So nothing has to be opened
# to the network, and revoking the server in CMD stops its metrics too.
#
# Services rather than scheduled tasks here, because both of these are long-running processes — unlike the
# agent itself, which is one shot an hour. sc.exe does the work: New-Service exists everywhere, but
# -StartupType Automatic plus a restart policy does not, and 2012 R2 has to work as well as 2022.
# ---------------------------------------------------------------------------------------------------
function Find-MetricBinary([string]$pattern, [string]$what, [string]$how) {
  $path = Join-Path (Join-Path $PSScriptRoot 'dist') $pattern
  $found = Get-ChildItem -Path $path -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
  if (-not $found) { throw "no $what in dist\ — on the CMD host run: $how, then copy the agent folder over" }
  return $found.FullName
}

function Install-Metrics {
  $exporterSrc = Find-MetricBinary 'windows_exporter-*-amd64.exe' 'windows_exporter' './fetch-windows-metrics.sh'
  $vmagentSrc  = Find-MetricBinary 'vmagent-*-windows-amd64.exe'  'vmagent'          './fetch-windows-metrics.sh'

  Copy-Item -Path $exporterSrc -Destination $ExporterExe -Force
  Copy-Item -Path $vmagentSrc  -Destination $VmagentExe  -Force
  New-Item -ItemType Directory -Force -Path $VmagentData | Out-Null
  Write-Host "installed $ExporterExe and $VmagentExe"

  if ((Test-Path $ScrapeConf) -and -not $Force) {
    # every 5 seconds since agent 0.5.0: the interval this installer used to write, and nothing else in the file
    $old = Get-Content -Path $ScrapeConf
    $new = $old -replace '^  scrape_interval: 30s$', '  scrape_interval: 5s' -replace '^  scrape_timeout: 10s$', '  scrape_timeout: 5s'
    if (($old -contains '  scrape_interval: 30s') -and ($old -contains '  scrape_timeout: 10s')) {
      $new | Set-Content -Path $ScrapeConf -Encoding ASCII
      Write-Host "$ScrapeConf - metrics are read every 5 seconds now"
    } else {
      Write-Host "$ScrapeConf already exists - left alone (-Force overwrites it)"
    }
  } else {
    @(
      '# What vmagent scrapes on THIS server. Only 127.0.0.1: nothing is opened to the network,',
      '# because vmagent pushes the result out to CMD itself.',
      '# Add a target and restart the service: Restart-Service cmd-vmagent',
      'global:',
      '  scrape_interval: 5s',
      '  scrape_timeout: 5s',
      '',
      'scrape_configs:',
      '  - job_name: windows',
      '    static_configs:',
      "      - targets: ['127.0.0.1:9182']",
      '',
      '  # vmagent own health, so a queue that keeps growing is visible in CMD and not only in the logs.',
      '  - job_name: vmagent',
      '    scrape_interval: 30s',
      '    static_configs:',
      "      - targets: ['127.0.0.1:8429']"
    ) | Set-Content -Path $ScrapeConf -Encoding ASCII
    Write-Host "wrote $ScrapeConf"
  }

  # the exporter: loopback only, and the same collectors a Linux node_exporter would give us
  $exporterArgs = '--web.listen-address=127.0.0.1:9182 ' +
                  '--collectors.enabled="cpu,cs,logical_disk,memory,net,os,system,service,textfile"'
  Register-CmdService $ExporterService 'CMD metrics - windows_exporter (loopback only)' "`"$ExporterExe`" $exporterArgs"

  # vmagent: scrape locally, push to the hub, keep the queue on disk while the hub is away
  $remote = "$Hub/api/agent/metrics"
  $vmagentArgs = "-promscrape.config=`"$ScrapeConf`" " +
                 "-remoteWrite.url=`"$remote`" " +
                 "-remoteWrite.bearerTokenFile=`"$TokenFile`" " +
                 "-remoteWrite.tmpDataPath=`"$VmagentData`" " +
                 '-remoteWrite.maxDiskUsagePerURL=1GB ' +
                 '-httpListenAddr=127.0.0.1:8429'
  if ($Insecure) { $vmagentArgs += ' -remoteWrite.tlsInsecureSkipVerify' }
  Register-CmdService $VmagentService 'CMD metrics - vmagent pushes this server metrics to the hub' "`"$VmagentExe`" $vmagentArgs"

  Write-Host 'metrics are set up: the graphs on this server page in CMD fill in within a minute or two'
}

# One service, created or updated, started, and told to come back after a crash.
function Register-CmdService([string]$name, [string]$description, [string]$command) {
  if (Get-Service -Name $name -ErrorAction SilentlyContinue) {
    Stop-Service -Name $name -Force -ErrorAction SilentlyContinue
    & sc.exe config $name binPath= $command start= auto | Out-Null
  } else {
    & sc.exe create $name binPath= $command start= auto | Out-Null
  }
  & sc.exe description $name $description | Out-Null
  # restart after a crash, three times, then leave it alone: a service that cannot start must be looked at
  & sc.exe failure $name reset= 86400 actions= restart/5000/restart/30000/restart/60000 | Out-Null
  Start-Service -Name $name
  Write-Host "service '$name' is $((Get-Service -Name $name).Status)"
}

if ($Metrics -eq 'push') { Install-Metrics }

Write-Host 'done. The server shows up in CMD on the map and in Settings -> Agents.'
