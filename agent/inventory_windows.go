//go:build windows

package main

// What this server is, on Windows.
//
// Windows keeps all of it in its own management data (CIM/WMI), and the way to read that without adding a
// dependency to this binary is the tool every supported Windows already has: PowerShell. One call returns
// one JSON object with everything, so the agent starts one process per snapshot, not four.
//
// This mirrors how the Linux side treats dmidecode and smartctl: the data comes from the system's own
// tools, and a tool that is missing or refuses leaves a field empty instead of failing the snapshot.
// Windows Server 2012 and newer have Get-CimInstance; on an older one the script falls back to
// Get-WmiObject, which answers the same questions.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const cimTimeout = 45 * time.Second

// The preamble both the snapshot and the sample-capture tool use: one way to ask a class, whether the
// machine is this one or another machine of the site read over WinRM. Shared so that the two never drift
// apart on how they reach a machine.
const cimPreamble = `
$ErrorActionPreference = 'SilentlyContinue'
function Get-CmdCim($class) {
  if ($env:CMD_TARGET) {
    # a machine of this site that cannot report itself: WMI over WinRM, with the account the collector was
    # given. Get-CimInstance speaks WinRM (WS-Man); where only the older DCOM path is open, Get-WmiObject
    # answers instead, which is what a Windows Server 2012 without WinRM needs.
    if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) {
      $r = Get-CimInstance -ClassName $class -CimSession $cmdSession
      if ($r) { return $r }
    }
    return Get-WmiObject -Class $class -ComputerName $env:CMD_TARGET -Credential $cmdCredential
  }
  if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) { return Get-CimInstance -ClassName $class }
  return Get-WmiObject -Class $class
}
if ($env:CMD_TARGET) {
  if ($env:CMD_TARGET_USER) {
    $cmdSecret = ConvertTo-SecureString $env:CMD_TARGET_PASSWORD -AsPlainText -Force
    $cmdCredential = New-Object System.Management.Automation.PSCredential($env:CMD_TARGET_USER, $cmdSecret)
    $cmdSession = New-CimSession -ComputerName $env:CMD_TARGET -Credential $cmdCredential -ErrorAction Stop
  } else {
    # no account given: the collector's own machine account, which is how a domain does it
    $cmdCredential = $null
    $cmdSession = New-CimSession -ComputerName $env:CMD_TARGET -ErrorAction Stop
  }
}
`

// One script, one answer. Every list is built with @() so that a machine with a single disk answers in the
// same shape as one with ten, and ConvertTo-Json is given a depth that covers the nesting below.
const cimScript = cimPreamble + `
$cs   = Get-CmdCim Win32_ComputerSystem        | Select-Object -First 1
$bios = Get-CmdCim Win32_BIOS                  | Select-Object -First 1
$prod = Get-CmdCim Win32_ComputerSystemProduct | Select-Object -First 1
$os   = Get-CmdCim Win32_OperatingSystem       | Select-Object -First 1
$nics = @(Get-CmdCim Win32_NetworkAdapter | Where-Object { $_.PhysicalAdapter -eq $true -and $_.MACAddress } |
  ForEach-Object { [pscustomobject]@{
    name  = if ($_.NetConnectionID) { $_.NetConnectionID } else { $_.Name }
    mac   = $_.MACAddress
    state = [string]$_.NetConnectionStatus
  } })
$disks = @(Get-CmdCim Win32_DiskDrive | ForEach-Object { [pscustomobject]@{
    index  = [int]$_.Index
    name   = $_.DeviceID
    model  = $_.Model
    serial = $_.SerialNumber
    size   = [string]$_.Size
    media  = $_.MediaType
  } })
$parts = @(Get-CmdCim Win32_Processor | ForEach-Object { [pscustomobject]@{
    kind = 'cpu'; slot = $_.SocketDesignation; maker = $_.Manufacturer; model = $_.Name; serial = ''; size = ''
  } }) + @(Get-CmdCim Win32_PhysicalMemory | ForEach-Object { [pscustomobject]@{
    kind = 'ram'; slot = $_.DeviceLocator; maker = $_.Manufacturer; model = $_.PartNumber; serial = $_.SerialNumber; size = [string]$_.Capacity
  } })
$out = [pscustomobject]@{
  name       = if ($cs.DNSHostName) { $cs.DNSHostName } else { $cs.Name }
  vendor     = $cs.Manufacturer
  model      = $cs.Model
  serial     = $bios.SerialNumber
  uuid       = $prod.UUID
  os         = (@($os.Caption, $os.Version) | Where-Object { $_ } ) -join ' '
  interfaces = $nics
  disks      = $disks
  parts      = $parts
}
if ($cmdSession) { Remove-CimSession $cmdSession -ErrorAction SilentlyContinue }
$out | ConvertTo-Json -Depth 5 -Compress
`

type cimAnswer struct {
	// what the machine calls itself; only a collected machine is asked, since the local one knows its own
	Name       string             `json:"name"`
	Vendor     string             `json:"vendor"`
	Model      string             `json:"model"`
	Serial     string             `json:"serial"`
	UUID       string             `json:"uuid"`
	OS         string             `json:"os"`
	Interfaces oneOrMany[cimNIC]  `json:"interfaces"`
	Disks      oneOrMany[cimDisk] `json:"disks"`
	Parts      oneOrMany[cimPart] `json:"parts"`
}

type cimNIC struct {
	Name  string `json:"name"`
	MAC   string `json:"mac"`
	State string `json:"state"`
}

type cimPart struct {
	Kind   string `json:"kind"`
	Slot   string `json:"slot"`
	Maker  string `json:"maker"`
	Model  string `json:"model"`
	Serial string `json:"serial"`
	Size   string `json:"size"`
}

type cimDisk struct {
	Index  int    `json:"index"`
	Name   string `json:"name"`
	Model  string `json:"model"`
	Serial string `json:"serial"`
	Size   string `json:"size"`
	Media  string `json:"media"`
}

// oneOrMany reads a field that PowerShell may write as a list or, when it holds a single item, as that item
// alone. Older ConvertTo-Json does the latter, and a machine with one disk is not a special case worth a
// second code path on the hub.
type oneOrMany[T any] []T

func (o *oneOrMany[T]) UnmarshalJSON(b []byte) error {
	b = bytes.TrimSpace(b)
	if len(b) == 0 || string(b) == "null" {
		*o = nil
		return nil
	}
	if b[0] == '[' {
		var many []T
		if err := json.Unmarshal(b, &many); err != nil {
			return err
		}
		*o = many
		return nil
	}
	var one T
	if err := json.Unmarshal(b, &one); err != nil {
		return err
	}
	*o = []T{one}
	return nil
}

// cim is read once per snapshot and kept, so that systemInfo, interfaces and disks — which the shared
// collect() calls one after another — do not start PowerShell three times. When the agent is collecting
// another machine, readCIM is called directly and this cache is what the platform functions then see.
var cimCache *cimAnswer

func cim() *cimAnswer {
	if cimCache != nil {
		return cimCache
	}
	answer, err := readCIM(nil)
	if err != nil {
		fmt.Fprintf(os.Stderr, "cmd-agent: could not read the system data (%v); sending what is known\n", err)
		answer = &cimAnswer{}
	}
	cimCache = answer
	return cimCache
}

// target is a machine of this site that cannot report itself. The password is passed to PowerShell through
// the environment, never on the command line, where every user on the machine could read it in the process
// list.
type target struct {
	Host     string
	User     string
	Password string
}

func readCIM(t *target) (*cimAnswer, error) {
	out, err := runPowerShell(t, cimScript)
	if err != nil {
		return nil, err
	}
	var parsed cimAnswer
	if err := json.Unmarshal(out, &parsed); err != nil {
		return nil, fmt.Errorf("the answer could not be parsed: %w", err)
	}
	return &parsed, nil
}

// runPowerShell runs a script and hands back exactly what it printed. Split out of readCIM because the
// sample-capture tool (sample_windows.go) wants the answer as it came, not parsed into CMD's own shape.
func runPowerShell(t *target, script string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), cimTimeout)
	defer cancel()
	// -NoProfile so a profile script cannot change what comes back; -NonInteractive so nothing ever waits
	cmdline := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script)
	if t != nil {
		cmdline.Env = append(os.Environ(),
			"CMD_TARGET="+t.Host,
			"CMD_TARGET_USER="+t.User,
			"CMD_TARGET_PASSWORD="+t.Password,
		)
	}
	return cmdline.Output()
}

// snapshotOf builds the snapshot of a machine the collector read over WinRM. It is the same shape the
// machine would send itself, so the hub, the registry's discovery and the map treat it like any other
// server — only the way in differs.
func snapshotOf(t *target, device string) (*Snapshot, error) {
	answer, err := readCIM(t)
	if err != nil {
		return nil, err
	}
	host := strings.TrimSpace(answer.Name)
	if host == "" {
		// the machine did not name itself: the address it was reached at is the next best thing
		host = t.Host
	}
	previous := cimCache
	cimCache = answer
	defer func() { cimCache = previous }()

	return &Snapshot{
		Version:    5,
		CapturedAt: time.Now().UTC().Format(time.RFC3339),
		Agent:      AgentInfo{Version: version},
		Host:       HostInfo{Hostname: host, Device: device, OS: osRelease()},
		System:     systemInfo(),
		Interfaces: interfaces(),
		Disks:      disks(),
		Parts:      parts(),
	}, nil
}

func systemInfo() SystemInfo {
	c := cim()
	return cleanSystem(SystemInfo{Vendor: c.Vendor, Model: c.Model, Serial: c.Serial, UUID: c.UUID})
}

// Windows names the link state as a number; only "connected" is worth saying plainly, and anything else is
// reported as down, the same word the Linux side uses.
func interfaces() []Interface {
	out := []Interface{}
	for _, n := range cim().Interfaces {
		mac := strings.ToLower(strings.TrimSpace(n.MAC))
		if mac == "" {
			continue
		}
		state := "down"
		if n.State == "2" {
			state = "up"
		}
		out = append(out, Interface{Name: strings.TrimSpace(n.Name), MAC: mac, State: state})
	}
	return out
}

// parts are the processors and the memory modules; Windows knows nothing of the power supplies.
func parts() []Part {
	out := []Part{}
	for _, x := range cim().Parts {
		p := Part{Kind: x.Kind, Slot: partText(x.Slot), Maker: partText(x.Maker), Model: partText(x.Model), Serial: partText(x.Serial), SizeBytes: parseSize(x.Size)}
		if len(out) < maxParts && (p.Kind == "cpu" && p.Model != "" || p.Kind == "ram" && p.SizeBytes > 0) {
			out = append(out, p)
		}
	}
	return out
}

func disks() []Disk {
	smart := smartctlPath()
	out := []Disk{}
	for _, d := range cim().Disks {
		disk := Disk{
			Name:       physicalDriveName(d.Name, d.Index),
			Model:      strings.TrimSpace(d.Model),
			Serial:     strings.TrimSpace(d.Serial),
			SizeBytes:  parseSize(d.Size),
			Rotational: !strings.Contains(strings.ToLower(d.Media), "ssd"),
		}
		if smart != "" {
			// smartmontools on Windows addresses a physical drive as /dev/pdN, N being its index
			fillFromSmartctl(smart, fmt.Sprintf("/dev/pd%d", d.Index), &disk)
		}
		out = append(out, disk)
	}
	return out
}

// physicalDriveName turns \\.\PHYSICALDRIVE0 into PhysicalDrive0 — short enough for a table and still the
// name an administrator sees in Disk Management.
func physicalDriveName(deviceID string, index int) string {
	if deviceID == "" {
		return fmt.Sprintf("PhysicalDrive%d", index)
	}
	name := deviceID
	if i := strings.LastIndex(name, `\`); i >= 0 {
		name = name[i+1:]
	}
	if strings.EqualFold(name, fmt.Sprintf("PHYSICALDRIVE%d", index)) {
		return fmt.Sprintf("PhysicalDrive%d", index)
	}
	return name
}

func parseSize(v string) int64 {
	n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

// virtKind is answered on Linux only: elsewhere the hub knows a virtual machine by the maker its firmware names.
func virtKind() string { return "" }
