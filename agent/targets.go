package main

// The list of things a collector reads at its site. One line each, in the file CMD_COLLECT_TARGETS names:
//
//	srv-old-01                     a Windows machine, read over WMI/WinRM (the default)
//	win://10.0.0.50   DOMAIN\reader
//	redfish://10.0.0.9   root      a BMC: iDRAC, iLO, XCC, anything that answers Redfish
//	snmp://10.0.0.2      public    a switch, a UPS, a PDU — the community after the address
//	snmp://10.0.0.3                community from CMD_COLLECT_COMMUNITY, or "public"
//
// Everything after a '#' is a comment. The second field is the account for that line alone: a user name for
// win and redfish, an SNMP community for snmp. Without it, the settings decide.

import (
	"bufio"
	"fmt"
	"os"
	"strings"
)

type targetScheme string

const (
	schemeWindows targetScheme = "win"
	schemeRedfish targetScheme = "redfish"
	schemeSNMP    targetScheme = "snmp"
)

type collectTarget struct {
	scheme targetScheme
	host   string
	// a user name (win, redfish) or an SNMP community; empty means the settings decide
	who string
}

func parseTargets(r *bufio.Scanner) ([]collectTarget, error) {
	out := []collectTarget{}
	for r.Scan() {
		line := r.Text()
		if i := strings.Index(line, "#"); i >= 0 {
			line = line[:i]
		}
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		t := collectTarget{scheme: schemeWindows, host: fields[0]}
		if scheme, rest, found := strings.Cut(t.host, "://"); found {
			switch targetScheme(strings.ToLower(scheme)) {
			case schemeWindows:
				t.scheme = schemeWindows
			case schemeRedfish:
				t.scheme = schemeRedfish
			case schemeSNMP:
				t.scheme = schemeSNMP
			default:
				return nil, fmt.Errorf("line %q: unknown kind %q — win, redfish or snmp", line, scheme)
			}
			t.host = rest
		}
		if t.host == "" {
			return nil, fmt.Errorf("line %q names no address", line)
		}
		if len(fields) > 1 {
			t.who = fields[1]
		}
		out = append(out, t)
	}
	return out, r.Err()
}

func readTargets(path string) ([]collectTarget, error) {
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fmt.Errorf("no target list at %s — one machine per line, see the README", path)
		}
		return nil, err
	}
	defer f.Close()

	out, err := parseTargets(bufio.NewScanner(f))
	if err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s names nothing to read", path)
	}
	return out, nil
}
