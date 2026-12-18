package main

// The collector: one enrolled agent that also reports what else stands at its site.
//
//   a machine that cannot report itself   → a snapshot of its own, under its own name (WMI over WinRM)
//   a BMC, a switch, a UPS, a PDU         → a device report, which the registry turns into proposals
//
// One target that is off, refuses, or has nothing open does not stop the others: a site is never fully in
// order, and a collector that gave up on the first failure would report nothing at all.

import (
	"fmt"
	"os"
	"strings"
)

const defaultCommunity = "public"

func collectTargets(cfg *Config) error {
	if err := cfg.requireHub(); err != nil {
		return err
	}
	token, err := readToken(cfg.TokenFile)
	if err != nil {
		return err
	}
	targets, err := readTargets(cfg.TargetsFile)
	if err != nil {
		return err
	}
	password, err := collectPassword(cfg)
	if err != nil {
		return err
	}

	devices := []ReportedDevice{}
	machines, failed := 0, 0

	for _, t := range targets {
		switch t.scheme {
		case schemeWindows:
			who := t.who
			if who == "" {
				who = cfg.CollectUser
			}
			snap, err := collectMachine(cfg, t.host, who, password)
			if err != nil {
				failed++
				fmt.Fprintf(os.Stderr, "cmd-agent: %s could not be read (%v)\n", t.host, err)
				continue
			}
			if err := sendSnapshot(cfg, token, snap); err != nil {
				failed++
				fmt.Fprintf(os.Stderr, "cmd-agent: %s was read but not sent (%v)\n", t.host, err)
				continue
			}
			machines++
			fmt.Printf("%s → %s\n", t.host, snap.Host.Hostname)

		case schemeRedfish:
			who := t.who
			if who == "" {
				who = cfg.CollectUser
			}
			dev, err := redfishDevice(t.host, who, password, cfg.BMCInsecure)
			if err != nil {
				failed++
				fmt.Fprintf(os.Stderr, "cmd-agent: BMC %s could not be read (%v)\n", t.host, err)
				continue
			}
			devices = append(devices, *dev)
			fmt.Printf("%s → %s\n", t.host, describeDevice(dev))

		case schemeSNMP:
			community := t.who
			if community == "" {
				community = cfg.CollectCommunity
			}
			if community == "" {
				community = defaultCommunity
			}
			dev, err := snmpDevice(t.host, community)
			if err != nil {
				failed++
				fmt.Fprintf(os.Stderr, "cmd-agent: %s did not answer SNMP (%v)\n", t.host, err)
				continue
			}
			devices = append(devices, *dev)
			fmt.Printf("%s → %s\n", t.host, describeDevice(dev))
		}
	}

	if len(devices) > 0 {
		if err := sendDevices(cfg, token, devices); err != nil {
			failed++
			fmt.Fprintf(os.Stderr, "cmd-agent: the devices were read but not sent (%v)\n", err)
		}
	}

	fmt.Printf("collected %d machines and %d devices, %d could not be read\n", machines, len(devices), failed)
	if machines == 0 && len(devices) == 0 {
		return fmt.Errorf("nothing at this site could be collected")
	}
	return nil
}

func describeDevice(d *ReportedDevice) string {
	parts := []string{d.Kind}
	if name := strings.TrimSpace(d.Name); name != "" {
		parts = append(parts, name)
	}
	if what := strings.TrimSpace(strings.Join([]string{d.Vendor, d.Model}, " ")); what != "" {
		parts = append(parts, what)
	}
	return strings.Join(parts, " ")
}

// collectPassword reads the account's password from its own file, never from the settings file, so that the
// settings can be read by anybody who may see the hub address while the password cannot.
func collectPassword(cfg *Config) (string, error) {
	if cfg.CollectUser == "" || cfg.CollectPasswordFile == "" {
		return "", nil
	}
	raw, err := os.ReadFile(cfg.CollectPasswordFile)
	if err != nil {
		return "", fmt.Errorf("the password file for %s could not be read: %w", cfg.CollectUser, err)
	}
	password := strings.TrimRight(string(raw), "\r\n")
	if password == "" {
		return "", fmt.Errorf("%s is empty", cfg.CollectPasswordFile)
	}
	return password, nil
}
