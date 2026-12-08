package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// The snapshot the hub accepts as version 5 (app/src/lib/registry/snapshot.ts). Everything is read from
// /sys where possible, so there is nothing to install on the host; the external tools below are optional
// and the snapshot is still useful without them.
type Snapshot struct {
	Version    int         `json:"version"`
	CapturedAt string      `json:"capturedAt"`
	Agent      AgentInfo   `json:"agent"`
	Host       HostInfo    `json:"host"`
	System     SystemInfo  `json:"system"`
	Interfaces []Interface `json:"interfaces"`
	Disks      []Disk      `json:"disks"`
}

type AgentInfo struct {
	Version string `json:"version"`
}

type HostInfo struct {
	Hostname string `json:"hostname"`
	Device   string `json:"device"`
	OS       string `json:"os"`
}

// SystemInfo is the chassis as the firmware describes it: what matches this server to a registry device.
type SystemInfo struct {
	Vendor string `json:"vendor"`
	Model  string `json:"model"`
	Serial string `json:"serial"`
	UUID   string `json:"uuid"`
}

type Interface struct {
	Name  string `json:"name"`
	MAC   string `json:"mac"`
	State string `json:"state"`
}

type Disk struct {
	Name       string `json:"name"`
	Model      string `json:"model"`
	Serial     string `json:"serial"`
	WWN        string `json:"wwn"`
	SizeBytes  int64  `json:"sizeBytes"`
	Rotational bool   `json:"rotational"`
	Health     string `json:"health,omitempty"` // ok / warn / fail, from smartctl when it is installed
}

const sysBlock = "/sys/block"
const sysNet = "/sys/class/net"
const sysDMI = "/sys/class/dmi/id"
const byID = "/dev/disk/by-id"

// collect reads everything this server can tell about itself without touching the network.
func collect(cfg *Config) (*Snapshot, error) {
	host := cfg.Hostname
	if host == "" {
		h, err := os.Hostname()
		if err != nil {
			return nil, fmt.Errorf("cannot read the hostname: %w", err)
		}
		host = h
	}
	return &Snapshot{
		Version:    5,
		CapturedAt: time.Now().UTC().Format(time.RFC3339),
		Agent:      AgentInfo{Version: version},
		Host:       HostInfo{Hostname: host, Device: cfg.Device, OS: osRelease()},
		System:     systemInfo(),
		Interfaces: interfaces(),
		Disks:      disks(),
	}, nil
}

// systemInfo prefers /sys/class/dmi/id (no tool needed, root reads the serial) and falls back to dmidecode.
func systemInfo() SystemInfo {
	s := SystemInfo{
		Vendor: readFile(filepath.Join(sysDMI, "sys_vendor")),
		Model:  readFile(filepath.Join(sysDMI, "product_name")),
		Serial: readFile(filepath.Join(sysDMI, "product_serial")),
		UUID:   readFile(filepath.Join(sysDMI, "product_uuid")),
	}
	if s.Serial == "" {
		s.Serial = dmidecode("system-serial-number")
	}
	if s.Model == "" {
		s.Model = dmidecode("system-product-name")
	}
	if s.Vendor == "" {
		s.Vendor = dmidecode("system-manufacturer")
	}
	if s.UUID == "" {
		s.UUID = dmidecode("system-uuid")
	}
	return cleanSystem(s)
}

// virtualNIC names what the host builds itself: bridges, bonds, the veth and tap of guests, docker.
// A VLAN carries a dot in its name. The MAC of such an interface says nothing about the hardware.
var virtualNIC = []string{"vmbr", "bond", "veth", "tap", "fwbr", "fwpr", "fwln", "docker", "br-", "virbr", "zt", "wg", "tun"}

// interfaces lists the network cards of this machine with their MACs — what the registry matches a device
// by. Physical cards are recognised by the device behind them; inside a container or a VM there is no such
// device, so an interface that is not one of the host's own constructions is taken as the machine's own.
func interfaces() []Interface {
	names, err := os.ReadDir(sysNet)
	if err != nil {
		return nil
	}
	out := []Interface{}
	for _, e := range names {
		name := e.Name()
		if name == "lo" || strings.Contains(name, ".") || hasPrefixAny(name, virtualNIC) {
			continue
		}
		// ARPHRD_ETHER: leave out loopback, tunnels and anything that is not ethernet
		if readFile(filepath.Join(sysNet, name, "type")) != "1" {
			continue
		}
		mac := strings.ToLower(readFile(filepath.Join(sysNet, name, "address")))
		if mac == "" || mac == "00:00:00:00:00:00" {
			continue
		}
		out = append(out, Interface{Name: name, MAC: mac, State: readFile(filepath.Join(sysNet, name, "operstate"))})
	}
	return out
}

func hasPrefixAny(name string, prefixes []string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(name, p) {
			return true
		}
	}
	return false
}

// disks lists whole disks with what identifies them. Virtual and removable devices are skipped.
// Behind a hardware RAID controller only the virtual disk is visible here — the drives themselves need
// the vendor tool (storcli / perccli / ssacli), which a later version will read.
func disks() []Disk {
	entries, err := os.ReadDir(sysBlock)
	if err != nil {
		return nil
	}
	wwnByDev := wwnLinks()
	smart := smartctlPath()
	out := []Disk{}
	for _, e := range entries {
		name := e.Name()
		if skipBlockDevice(name) {
			continue
		}
		dir := filepath.Join(sysBlock, name)
		sectors, _ := strconv.ParseInt(readFile(filepath.Join(dir, "size")), 10, 64)
		d := Disk{
			Name:       name,
			Model:      diskModel(dir, name),
			Serial:     diskSerial(dir, name),
			WWN:        wwnByDev[name],
			SizeBytes:  sectors * 512,
			Rotational: readFile(filepath.Join(dir, "queue/rotational")) == "1",
		}
		if d.WWN == "" {
			d.WWN = normalizeWWN(readFile(filepath.Join(dir, "device/wwid")))
		}
		if smart != "" {
			fillFromSmartctl(smart, &d)
		}
		// disks behind a RAID controller have no serial anywhere: their WWN is the only stable identifier,
		// and the registry needs one to track the disk at all
		if d.Serial == "" {
			d.Serial = strings.TrimPrefix(d.WWN, "0x")
		}
		out = append(out, d)
	}
	return out
}

func skipBlockDevice(name string) bool {
	for _, prefix := range []string{"loop", "ram", "dm-", "md", "sr", "zram", "fd", "zd"} {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return readFile(filepath.Join(sysBlock, name, "removable")) == "1"
}

func diskModel(dir, name string) string {
	if m := readFile(filepath.Join(dir, "device/model")); m != "" {
		vendor := readFile(filepath.Join(dir, "device/vendor"))
		if vendor != "" && !strings.EqualFold(vendor, "ATA") && !strings.HasPrefix(strings.ToUpper(m), strings.ToUpper(vendor)) {
			return strings.TrimSpace(vendor + " " + m)
		}
		return m
	}
	// NVMe keeps its model one level up, in the controller
	if strings.HasPrefix(name, "nvme") {
		return readFile(filepath.Join(dir, "device/device/model"))
	}
	return ""
}

// diskSerial returns a real serial number or nothing: a WWN is not a serial, and is only used as a last
// resort identifier (see disks), because the registry tracks a disk by whatever identifies it.
func diskSerial(dir, name string) string {
	if s := readFile(filepath.Join(dir, "device/serial")); s != "" {
		return s
	}
	if strings.HasPrefix(name, "nvme") {
		return readFile(filepath.Join(dir, "device/device/serial"))
	}
	return ""
}

// wwnLinks maps a device name to its WWN, as udev published it in /dev/disk/by-id.
func wwnLinks() map[string]string {
	out := map[string]string{}
	entries, err := os.ReadDir(byID)
	if err != nil {
		return out
	}
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), "wwn-") || strings.Contains(e.Name(), "-part") {
			continue
		}
		target, err := filepath.EvalSymlinks(filepath.Join(byID, e.Name()))
		if err != nil {
			continue
		}
		out[filepath.Base(target)] = normalizeWWN(strings.TrimPrefix(e.Name(), "wwn-"))
	}
	return out
}

func normalizeWWN(v string) string {
	v = strings.TrimSpace(strings.ToLower(v))
	v = strings.TrimPrefix(v, "naa.")
	if i := strings.LastIndex(v, " "); i >= 0 {
		v = v[i+1:]
	}
	if v != "" && !strings.HasPrefix(v, "0x") && isHex(v) {
		v = "0x" + v
	}
	return v
}

func isHex(v string) bool {
	for _, r := range v {
		if !strings.ContainsRune("0123456789abcdef", r) {
			return false
		}
	}
	return v != ""
}

func cleanSystem(s SystemInfo) SystemInfo {
	// firmware that was never filled in says so in words — those are not serial numbers
	junk := []string{"to be filled by o.e.m.", "system serial number", "not specified", "default string", "none", "0123456789"}
	clean := func(v string) string {
		for _, j := range junk {
			if strings.EqualFold(strings.TrimSpace(v), j) {
				return ""
			}
		}
		return v
	}
	s.Vendor, s.Model, s.Serial, s.UUID = clean(s.Vendor), clean(s.Model), clean(s.Serial), clean(s.UUID)
	return s
}

func printJSON(v any) error {
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}

func readFile(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// dmidecode is optional: when it is missing or refuses, the field stays empty.
func dmidecode(key string) string {
	path, err := exec.LookPath("dmidecode")
	if err != nil {
		return ""
	}
	out, err := exec.Command(path, "-s", key).Output()
	if err != nil {
		return ""
	}
	// dmidecode prints a comment line first on some versions
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if line != "" && !strings.HasPrefix(line, "#") {
			return line
		}
	}
	return ""
}
