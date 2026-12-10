package main

import (
	"fmt"
	"testing"
)

// What the agent notices between two snapshots. The point of these tests is the noise it must NOT make:
// a first snapshot is not "everything is new", a missing smartctl is not a disk getting better, and a
// disk that moved from sda to sdb is not a disk that disappeared.

func snap(disks []Disk, nics []Interface, sys SystemInfo) *Snapshot {
	return &Snapshot{Version: 5, CapturedAt: "2026-12-10T12:00:00Z", Host: HostInfo{Hostname: "srv-01"},
		System: sys, Disks: disks, Interfaces: nics}
}

func kinds(events []Event) map[string]Event {
	out := map[string]Event{}
	for _, e := range events {
		out[e.Kind+"/"+e.Subject] = e
	}
	return out
}

func TestFirstSnapshotIsNotNews(t *testing.T) {
	now := snap([]Disk{{Name: "sda", Serial: "S1"}}, []Interface{{Name: "eth0", MAC: "aa", State: "up"}}, SystemInfo{})
	if got := diffSnapshots(nil, now); len(got) != 0 {
		t.Fatalf("a server's first snapshot should produce no events, got %d", len(got))
	}
	if got := diffSnapshots(now, nil); len(got) != 0 {
		t.Fatalf("nothing to compare against should produce no events, got %d", len(got))
	}
}

func TestDiskGoneAndNew(t *testing.T) {
	old := snap([]Disk{{Name: "sda", Serial: "S1", Model: "ST4000"}, {Name: "sdb", Serial: "S2"}}, nil, SystemInfo{})
	now := snap([]Disk{{Name: "sda", Serial: "S1", Model: "ST4000"}, {Name: "sdc", Serial: "S3"}}, nil, SystemInfo{})
	got := kinds(diffSnapshots(old, now))

	gone, ok := got["disk-gone/sdb"]
	if !ok {
		t.Fatal("a disk that is no longer there must be an event")
	}
	if gone.Severity != "bad" {
		t.Errorf("a disk that disappeared is bad news, got %q", gone.Severity)
	}
	if _, ok := got["disk-new/sdc"]; !ok {
		t.Error("a disk that appeared must be an event")
	}
	if len(got) != 2 {
		t.Errorf("exactly two events expected, got %d: %v", len(got), got)
	}
}

func TestDiskKeptItsIdentityWhenTheNameMoved(t *testing.T) {
	// a controller re-enumerated: the same disk by serial, a different kernel name. Not news.
	old := snap([]Disk{{Name: "sda", Serial: "S1"}}, nil, SystemInfo{})
	now := snap([]Disk{{Name: "sdb", Serial: "S1"}}, nil, SystemInfo{})
	if got := diffSnapshots(old, now); len(got) != 0 {
		t.Fatalf("a renamed disk is the same disk, got %v", got)
	}
}

func TestDiskHealth(t *testing.T) {
	old := snap([]Disk{{Name: "sda", Serial: "S1", Health: "ok"}}, nil, SystemInfo{})
	now := snap([]Disk{{Name: "sda", Serial: "S1", Health: "fail"}}, nil, SystemInfo{})
	got := kinds(diffSnapshots(old, now))
	e, ok := got["disk-health/sda"]
	if !ok {
		t.Fatal("health that changed must be an event")
	}
	if e.Severity != "bad" || e.Detail["from"] != "ok" || e.Detail["to"] != "fail" {
		t.Errorf("the event must carry both values and the right weight: %+v", e)
	}
}

func TestMissingSmartctlIsNotRecovery(t *testing.T) {
	old := snap([]Disk{{Name: "sda", Serial: "S1", Health: "fail"}}, nil, SystemInfo{})
	now := snap([]Disk{{Name: "sda", Serial: "S1"}}, nil, SystemInfo{}) // no health this run
	if got := diffSnapshots(old, now); len(got) != 0 {
		t.Fatalf("health that stopped being read is not health that improved, got %v", got)
	}
}

func TestLinkStateChanges(t *testing.T) {
	old := snap(nil, []Interface{{Name: "eth0", MAC: "aa", State: "up"}, {Name: "eth1", MAC: "bb", State: "down"}}, SystemInfo{})
	now := snap(nil, []Interface{{Name: "eth0", MAC: "aa", State: "down"}, {Name: "eth1", MAC: "bb", State: "up"}}, SystemInfo{})
	got := kinds(diffSnapshots(old, now))

	down, ok := got["link-down/eth0"]
	if !ok || down.Severity != "warn" {
		t.Errorf("a link that went down must be a warning: %+v", down)
	}
	if up, ok := got["link-up/eth1"]; !ok || up.Severity != "info" {
		t.Errorf("a link that came back is information: %+v", up)
	}
}

func TestUnknownLinkStateIsNotAnEvent(t *testing.T) {
	// what a virtual interface says about itself; neither up nor down is a thing that happened
	old := snap(nil, []Interface{{Name: "veth0", MAC: "aa", State: "up"}}, SystemInfo{})
	now := snap(nil, []Interface{{Name: "veth0", MAC: "aa", State: "unknown"}}, SystemInfo{})
	if got := diffSnapshots(old, now); len(got) != 0 {
		t.Fatalf("an unknown link state is not an event, got %v", got)
	}
}

func TestCardsComeAndGoByMac(t *testing.T) {
	old := snap(nil, []Interface{{Name: "eth0", MAC: "aa", State: "up"}}, SystemInfo{})
	now := snap(nil, []Interface{{Name: "ens1", MAC: "aa", State: "up"}, {Name: "eth1", MAC: "cc", State: "up"}}, SystemInfo{})
	got := kinds(diffSnapshots(old, now))
	if _, renamed := got["nic-gone/eth0"]; renamed {
		t.Error("a card that was only renamed has not gone anywhere")
	}
	if _, ok := got["nic-new/eth1"]; !ok {
		t.Error("a card that appeared must be an event")
	}
}

func TestChassisChanged(t *testing.T) {
	old := snap(nil, nil, SystemInfo{Vendor: "Dell", Model: "R630", Serial: "AAA"})
	now := snap(nil, nil, SystemInfo{Vendor: "Dell", Model: "R640", Serial: "BBB"})
	got := kinds(diffSnapshots(old, now))
	e, ok := got["chassis-changed/R640"]
	if !ok {
		t.Fatalf("iron that became other iron must be an event, got %v", got)
	}
	if e.Detail["fromSerial"] != "AAA" || e.Detail["toSerial"] != "BBB" {
		t.Errorf("the event must say what it was and what it is: %+v", e.Detail)
	}
}

func TestDmidecodeArrivingIsNotNewIron(t *testing.T) {
	// the tool was installed between two runs: fields that were empty now have values. Not a swap.
	old := snap(nil, nil, SystemInfo{})
	now := snap(nil, nil, SystemInfo{Vendor: "Dell", Model: "R630", Serial: "AAA"})
	if got := diffSnapshots(old, now); len(got) != 0 {
		t.Fatalf("fields that were simply unread before are not a changed chassis, got %v", got)
	}
}

func TestBatchIsCapped(t *testing.T) {
	before := []Disk{}
	for i := 0; i < maxEventBatch+50; i++ {
		before = append(before, Disk{Name: fmt.Sprintf("sd%d", i), Serial: fmt.Sprintf("S%d", i)})
	}
	got := diffSnapshots(snap(before, nil, SystemInfo{}), snap(nil, nil, SystemInfo{}))
	if len(got) != maxEventBatch {
		t.Fatalf("a batch must be capped at %d, got %d", maxEventBatch, len(got))
	}
}
