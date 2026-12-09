package main

import (
	"bufio"
	"strings"
	"testing"
)

// The target list is what an administrator types by hand at three in the morning, so what it forgives and
// what it refuses is worth pinning down.
func TestParseTargets(t *testing.T) {
	in := `
# the machines of this site
srv-old-01
win://10.0.0.50      DOMAIN\reader
redfish://10.0.0.9      root          # the BMC of the old box
snmp://10.0.0.2         public
snmp://10.0.0.3
`
	got, err := parseTargets(bufio.NewScanner(strings.NewReader(in)))
	if err != nil {
		t.Fatalf("a correct list was refused: %v", err)
	}
	if len(got) != 5 {
		t.Fatalf("expected 5 targets, got %d: %+v", len(got), got)
	}
	if got[0].scheme != schemeWindows || got[0].host != "srv-old-01" || got[0].who != "" {
		t.Errorf("a bare address should be a Windows machine with no account of its own: %+v", got[0])
	}
	if got[1].scheme != schemeWindows || got[1].host != "10.0.0.50" || got[1].who != `DOMAIN\reader` {
		t.Errorf("win:// with an account: %+v", got[1])
	}
	if got[2].scheme != schemeRedfish || got[2].host != "10.0.0.9" || got[2].who != "root" {
		t.Errorf("a comment after the account must not become part of it: %+v", got[2])
	}
	if got[3].scheme != schemeSNMP || got[3].who != "public" {
		t.Errorf("snmp:// with a community: %+v", got[3])
	}
	if got[4].who != "" {
		t.Errorf("no community on the line means the settings decide: %+v", got[4])
	}
}

func TestParseTargetsRefusesWhatItCannotRead(t *testing.T) {
	for _, line := range []string{"ipmi://10.0.0.9", "://nothing"} {
		if _, err := parseTargets(bufio.NewScanner(strings.NewReader(line))); err == nil {
			t.Errorf("%q should have been refused rather than read as something else", line)
		}
	}
}

func TestSNMPKindAndVendor(t *testing.T) {
	cases := []struct{ descr, kind, vendor string }{
		{"Cisco IOS Software, Catalyst L3 Switch Software", "switch", "Cisco"},
		// a line that does not say what the box is stays "other" even when the vendor is obvious: the hub
		// shows the description and a person picks the role, which beats a confident guess that is wrong
		{"Cisco IOS Software, C2960 Software", "other", "Cisco"},
		{"APC Web/SNMP Management Card (Smart-UPS 1500)", "ups", "APC"},
		{"Raritan Dominion PX2 rack power distribution unit", "pdu", "Raritan"},
		{"RouterOS RB4011", "router", "MikroTik"},
		{"something nobody has ever heard of", "other", ""},
	}
	for _, c := range cases {
		if got := snmpKindOf(c.descr); got != c.kind {
			t.Errorf("%q: kind %q, expected %q", c.descr, got, c.kind)
		}
		if got := snmpVendorOf(c.descr); got != c.vendor {
			t.Errorf("%q: vendor %q, expected %q", c.descr, got, c.vendor)
		}
	}
}

// A GetRequest the agent builds has to be readable as one: the fields in order, the community where a box
// looks for it, and a NULL where the answer will go.
func TestSNMPRequestShape(t *testing.T) {
	packet, err := snmpRequest("public", 42, [][]int{oidSysDescr})
	if err != nil {
		t.Fatalf("the request could not be built: %v", err)
	}
	if packet[0] != 0x30 {
		t.Fatalf("a message is a sequence, got tag %#x", packet[0])
	}
	if !strings.Contains(string(packet), "public") {
		t.Error("the community is not in the packet")
	}
	if !containsBytes(packet, []byte{0xa0}) {
		t.Error("no GetRequest tag in the packet")
	}
	if !containsBytes(packet, []byte{0x05, 0x00}) {
		t.Error("no NULL where the value will come back")
	}
}

func containsBytes(haystack, needle []byte) bool {
	return strings.Contains(string(haystack), string(needle))
}
