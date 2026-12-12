//go:build darwin

package main

import "fmt"

// Reading a machine that cannot report itself is Windows work: WMI over WinRM is what those boxes answer,
// and a Windows at the site reads them with the tools it already has. The rest of the collector — a BMC
// over Redfish, a switch, a UPS or a PDU over SNMP — is network and JSON, and runs here as it does
// everywhere else.
func collectMachine(*Config, string, string, string) (*Snapshot, error) {
	return nil, fmt.Errorf("reading a Windows machine needs the Windows build of the agent; a BMC (redfish://) and SNMP boxes (snmp://) work here")
}
