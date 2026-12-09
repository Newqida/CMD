package main

import (
	"encoding/json"
	"fmt"
	"os"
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
