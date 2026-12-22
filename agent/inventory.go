package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The snapshot the hub accepts as version 5 (app/src/lib/registry/snapshot.ts).
//
// What goes into it is read per platform — inventory_linux.go from the kernel's own files, and
// inventory_windows.go from the system's own management data — and the shape the hub sees is the same either
// way. Everything the platform needs a tool for is optional: a missing tool leaves a field empty and the
// snapshot is still sent.
type Snapshot struct {
	Version    int         `json:"version"`
	CapturedAt string      `json:"capturedAt"`
	Agent      AgentInfo   `json:"agent"`
	Host       HostInfo    `json:"host"`
	System     SystemInfo  `json:"system"`
	Interfaces []Interface `json:"interfaces"`
	Disks      []Disk      `json:"disks"`
	// which bay of which box each disk stands in, where the hardware says so
	Enclosures []Enclosure `json:"enclosures,omitempty"`
	// the expansion slots and the card in each, where the firmware lists them
	Slots []Slot `json:"slots,omitempty"`
	// processors, memory modules, power supplies
	Parts []Part `json:"parts,omitempty"`
}

type AgentInfo struct {
	Version string `json:"version"`
	// which set of files the installer put here, as the hub names it (install.sh writes it next to the token);
	// empty when the agent came some other way
	Revision string `json:"revision,omitempty"`
}

type HostInfo struct {
	Hostname string `json:"hostname"`
	Device   string `json:"device"`
	OS       string `json:"os"`
	// lxc, docker, kvm, vmware … when this is not a machine but a part of one; empty on real iron
	Virt string `json:"virt,omitempty"`
}

// SystemInfo is the chassis as the firmware describes it: what matches this server to a registry device.
type SystemInfo struct {
	Vendor string `json:"vendor"`
	Model  string `json:"model"`
	Serial string `json:"serial"`
	UUID   string `json:"uuid"`
	// what shape the iron is — rack / tower / desktop / laptop / other — so the hub can draw a laptop as a
	// laptop under the rack instead of a 1U box in it. Empty when the firmware does not say.
	Kind string `json:"kind,omitempty"`
}

// chassisKind turns the SMBIOS chassis type (DMTF DSP0134, table 17) into the four shapes CMD draws.
func chassisKind(code string) string {
	switch strings.TrimSpace(code) {
	case "8", "9", "10", "14", "30", "31", "32":
		return "laptop" // portable, laptop, notebook, sub-notebook, tablet, convertible, detachable
	case "3", "4", "5", "6", "13", "15", "16", "34", "35", "36":
		return "desktop" // desktop, low-profile, pizza box, mini tower, all-in-one, space-saving, lunch box, embedded, mini PC, stick
	case "7":
		return "tower"
	case "17", "23", "28", "29":
		return "rack" // main server chassis, rack mount, blade, blade enclosure
	case "":
		return ""
	}
	return "other"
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
	// a disk behind a RAID controller: whose, and in which bay by the number printed on the server
	Raid string `json:"raid,omitempty"`
	Bay  *int   `json:"bay,omitempty"`
}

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
	virt := virtKind()
	system, drives, boxes := systemInfo(), disks(), enclosures()
	if isContainer(virt) {
		// A container shares its host's kernel, and /sys there is the host's: its chassis serial, its disks.
		// Reported as they stand they made a small container a second copy of the server it runs on.
		system, drives, boxes = SystemInfo{}, []Disk{}, nil
	} else {
		drives = withRaidDisks(drives, raidReadings(smartctlPath()))
	}
	return &Snapshot{
		Version:    5,
		CapturedAt: time.Now().UTC().Format(time.RFC3339),
		Agent:      AgentInfo{Version: version, Revision: installedRevision(cfg)},
		Host:       HostInfo{Hostname: host, Device: cfg.Device, OS: osRelease(), Virt: virt},
		System:     system,
		Interfaces: interfaces(),
		Disks:      drives,
		Enclosures: boxes,
		Slots:      slots(),
		Parts:      parts(),
	}, nil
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

// isContainer tells a container, which sees its host's hardware, from a virtual machine, which has its own.
func isContainer(virt string) bool {
	switch virt {
	case "lxc", "lxc-libvirt", "openvz", "docker", "podman", "systemd-nspawn", "rkt", "wsl", "proot", "pouch", "container-other":
		return true
	}
	return false
}

// installedRevision is what install.sh wrote after a complete install or update.
func installedRevision(cfg *Config) string {
	b, err := os.ReadFile(filepath.Join(filepath.Dir(cfg.TokenFile), "revision"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// withRaidDisks adds the disks that stand behind a RAID controller to those the system lists itself.
func withRaidDisks(list []Disk, raid []DiskReading) []Disk {
	own := len(list)
next:
	for _, r := range raid {
		for i := range list[:own] {
			if sameSerial(list[i].Serial, r.Serial) { // a controller in pass-through shows the disk as well
				list[i].Raid, list[i].Bay = r.Raid, r.Bay
				continue next
			}
		}
		list = append(list, Disk{Name: r.Name, Model: r.Model, Serial: r.Serial, SizeBytes: r.SizeBytes, Rotational: r.Media == "hdd", Health: r.Health, Raid: r.Raid, Bay: r.Bay})
	}
	return list
}
