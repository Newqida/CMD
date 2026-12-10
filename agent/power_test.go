package main

import (
	"bufio"
	"strings"
	"testing"
)

// The point of these: a power action may only ever reach a board this collector was pointed at, and only in
// one of the three shapes a person can ask for.

func TestResetTypeForEveryAction(t *testing.T) {
	cases := map[string]string{"off": "GracefulShutdown", "restart": "GracefulRestart", "on": "On"}
	for action, want := range cases {
		got, err := resetTypeFor(action)
		if err != nil {
			t.Fatalf("%s: %v", action, err)
		}
		if got != want {
			t.Errorf("%s → %q, expected %q", action, got, want)
		}
	}
}

func TestResetTypeRefusesAnythingElse(t *testing.T) {
	// anything a newer hub invents is refused here rather than guessed at: a wrong ResetType is a cold
	// power cut on hardware that was asked for a graceful one
	for _, action := range []string{"", "reset", "ForceOff", "off ", "OFF", "nmi"} {
		if _, err := resetTypeFor(action); err == nil {
			t.Errorf("%q was accepted as a power action", action)
		}
	}
}

func targetsFrom(t *testing.T, lines string) []collectTarget {
	t.Helper()
	parsed, err := parseTargets(bufio.NewScanner(strings.NewReader(lines)))
	if err != nil {
		t.Fatalf("targets: %v", err)
	}
	return parsed
}

func TestRedfishTargetForFindsTheLineAndItsAccount(t *testing.T) {
	targets := targetsFrom(t, "redfish://10.0.0.9   bmcreader\nsnmp://10.0.0.2 public\nsrv-old-01\n")
	who, found := redfishTargetFor(targets, "10.0.0.9")
	if !found {
		t.Fatal("the redfish line was not found")
	}
	if who != "bmcreader" {
		t.Errorf("account %q, expected bmcreader", who)
	}
}

func TestRedfishTargetForIgnoresCase(t *testing.T) {
	targets := targetsFrom(t, "redfish://BMC-01.example.com root\n")
	if _, found := redfishTargetFor(targets, "bmc-01.example.com"); !found {
		t.Error("an address that differs only in case was treated as another machine")
	}
}

func TestRedfishTargetForRefusesWhatIsNotRead(t *testing.T) {
	targets := targetsFrom(t, "redfish://10.0.0.9 root\nsnmp://10.0.0.2 public\n")
	// the switch answers SNMP, and cutting a switch is not a machine's power button
	if _, found := redfishTargetFor(targets, "10.0.0.2"); found {
		t.Error("an SNMP line was accepted as a power target")
	}
	// an address nobody pointed this collector at: the whole reason the check exists
	if _, found := redfishTargetFor(targets, "10.0.0.250"); found {
		t.Error("an address outside the targets file was accepted")
	}
	if _, found := redfishTargetFor(nil, "10.0.0.9"); found {
		t.Error("a collector with no targets at all accepted one")
	}
}

func TestPowerOnceRefusesWhenTheMachineDidNotAllowIt(t *testing.T) {
	// the hub's grant is only half of it; without this the agent never even asks what is waiting
	cfg := &Config{HubURL: "http://hub.invalid", Power: false}
	busy, err := powerOnce(cfg)
	if err == nil {
		t.Fatal("power ran on a machine that never turned it on")
	}
	if busy {
		t.Error("it claims to have done something")
	}
	if !strings.Contains(err.Error(), "CMD_AGENT_POWER") {
		t.Errorf("the refusal does not say how to allow it: %v", err)
	}
}
