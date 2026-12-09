//go:build linux

package main

import "fmt"

// Reading a machine that cannot report itself is Windows work: those machines are old Windows boxes, and
// WMI over WinRM is what they answer — a Windows at the site reads them with the tools it already has.
// The rest of the collector — a BMC over Redfish, a switch, a UPS or a PDU over SNMP — is network and JSON,
// and runs on either platform.
func collectMachine(*Config, string, string, string) (*Snapshot, error) {
	return nil, fmt.Errorf("reading a Windows machine needs the Windows build of the agent; a BMC (redfish://) and SNMP boxes (snmp://) work here")
}
