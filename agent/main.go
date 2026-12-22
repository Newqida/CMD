// cmd-agent — the CMD agent. It reports and nothing else: there is no code here that receives a command
// from the hub, so a security team can check that in the binary. Two things are said by the hub at all, and both
// only to a collector: which boxes of its site to read (sources.go — reading is all it can do there), and, on a
// machine whose own administrator allowed it, a power request (power.go).
// Standard library only, no dependencies,
// built static (see build.sh), so it also runs on old distributions.
//
//	cmd-agent enrol --hub URL --token cmd-enrol-…   exchange a one-time token for this server's own
//	cmd-agent once                                  collect and send one snapshot (spools it when offline)
//	cmd-agent collect                               read the machines of this site that cannot report themselves
//	cmd-agent sources                               read the sources of this site, until stopped (a collector)
//	cmd-agent fans off|on                           forbid CMD to set the fan speed of the servers this machine reads
//	cmd-agent ports off|on                          forbid CMD to change the ports of the switches this machine reads
//	cmd-agent bmc-power off|on                      forbid CMD to turn servers on and off through their iDRAC / iLO
//	cmd-agent backups off|on                        forbid CMD to start backups on the Proxmox hosts this machine reads
//	cmd-agent update off|on                         forbid CMD to update this agent from the hub
//	cmd-agent disks                                 send health and temperature of the disks, RAID ones too (once)
//	cmd-agent run                                   the same on a timer, until stopped
//	cmd-agent show                                  print what would be sent, send nothing
//	cmd-agent version
//
// Settings: /etc/default/cmd-agent (shell KEY=value), the token in its own file, mode 600.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"time"
)

const version = "0.8.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintf(os.Stderr, "cmd-agent: %v\n", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		usage()
		return errors.New("a command is required")
	}
	cmd, rest := args[0], args[1:]

	switch cmd {
	case "version", "--version", "-v":
		fmt.Println(version)
		return nil
	case "help", "--help", "-h":
		usage()
		return nil
	case "enrol", "once", "run", "show", "collect", "sample", "power", "sources", "disks", "fans", "ports", "bmc-power", "backups", "update":
		// handled below, after the flags are parsed
	default:
		usage()
		return fmt.Errorf("unknown command %q", cmd)
	}

	fs := flag.NewFlagSet(cmd, flag.ContinueOnError)
	hub := fs.String("hub", "", "hub address, e.g. https://cmd.example.com")
	token := fs.String("token", "", "one-time enrolment token (enrol only)")
	hostname := fs.String("hostname", "", "report under this name instead of the system hostname")
	device := fs.String("device", "", "registry device id (slug) this server is, when it is already known")
	interval := fs.Duration("interval", 0, "how often to send a snapshot in run mode")
	insecure := fs.Bool("insecure", false, "accept a hub certificate that cannot be verified")
	conf := fs.String("config", defaultConfigFile, "settings file")
	out := fs.String("out", "", "file to write the sample to (sample only)")
	check := fs.Bool("check", false, "sources: say whether this agent has any to read, and stop; disks: print them instead of sending")
	raw := fs.Bool("raw", false, "keep serial numbers, addresses and names in the sample (sample only; do not send such a file on)")
	// Flags may come before or after the target. Go's flag package stops at the first word that is not a
	// flag, so `sample snmp://10.0.0.2 public --out x.json` would otherwise hand --out to the target as a
	// third word and refuse it. This loop parses, keeps the word, and carries on — the usual remedy.
	rest, err := parseInterspersed(fs, rest)
	if err != nil {
		return err
	}

	cfg, err := loadConfig(*conf)
	if err != nil {
		return err
	}
	cfg.override(*hub, *hostname, *device, *interval, *insecure)

	switch cmd {
	case "show":
		snap, err := collect(cfg)
		if err != nil {
			return err
		}
		return printJSON(snap)
	case "enrol":
		if *token == "" {
			return errors.New("enrol needs --token (an admin creates it in CMD: Settings → Agents)")
		}
		return enrol(cfg, *token)
	case "once":
		return sendOnce(cfg)
	case "collect":
		return collectTargets(cfg)
	case "sample":
		// what is left after the flags is the target, in the syntax of the targets file
		return captureSample(cfg, rest, *out, *raw)
	case "run":
		return loop(cfg)
	case "sources":
		if *check {
			return checkCollector(cfg)
		}
		if err := sourcesLoop(cfg); !errors.Is(err, errStopped) {
			return err
		}
		return nil
	case "disks":
		if *check { // what would be sent, on the screen
			return printJSON(diskReadings())
		}
		return sendDisks(cfg)
	case "fans", "ports", "bmc-power", "backups", "update":
		return setAllowed(cfg, cmd, rest)
	case "power":
		// one round, for a machine driven by cron and for seeing with your own eyes that it works
		if _, err := powerOnce(cfg); err != nil {
			return err
		}
		return nil
	}
	return nil
}

// loop sends a snapshot now and then on the interval. Failures are spooled, never fatal: a server that
// cannot reach the hub keeps collecting and catches up once the hub is back.
func loop(cfg *Config) error {
	// power runs beside the snapshots, never instead of them, and only where this machine's own
	// administrator allowed it: an hour is the right interval for an inventory and useless for a power
	// request (power.go)
	if cfg.Power {
		go powerLoop(cfg)
	}
	// quiet on an agent that is no collector: the hub says so once and the loop ends
	go func() {
		err := sourcesLoop(cfg)
		if errors.Is(err, errStopped) {
			os.Exit(0) // it took the signal, and with it the ending of all of this
		}
		if err != nil && !errors.Is(err, errNotCollector) {
			fmt.Fprintf(os.Stderr, "cmd-agent: %v\n", err)
		}
	}()
	go func() {
		for {
			if err := sendDisks(cfg); err != nil {
				fmt.Fprintf(os.Stderr, "cmd-agent: %v\n", err)
			}
			time.Sleep(diskInterval)
		}
	}()
	for {
		if err := sendOnce(cfg); err != nil {
			fmt.Fprintf(os.Stderr, "cmd-agent: %v\n", err)
		}
		time.Sleep(cfg.Interval)
	}
}

// parseInterspersed parses the flags of a command whose words and flags may come in any order, and returns
// the words. Each round takes the flags it finds, keeps the first plain word and starts again on the rest.
func parseInterspersed(fs *flag.FlagSet, args []string) ([]string, error) {
	words := []string{}
	for {
		if err := fs.Parse(args); err != nil {
			return nil, err
		}
		if fs.NArg() == 0 {
			return words, nil
		}
		words = append(words, fs.Arg(0))
		args = fs.Args()[1:]
	}
}

func usage() {
	fmt.Fprint(os.Stderr, `cmd-agent `+version+` — reports this server to a CMD hub (report-only).

  cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-…
  cmd-agent once
  cmd-agent run
  cmd-agent collect
  cmd-agent sources                           read what the site's page in CMD lists (a collector)
  cmd-agent fans off|on                       forbid CMD to set the fan speed of the servers read from here
  cmd-agent ports off|on                      forbid CMD to change the ports of the switches read from here
  cmd-agent bmc-power off|on                  forbid CMD to turn servers on and off through their iDRAC / iLO
  cmd-agent backups off|on                    forbid CMD to start backups on the Proxmox hosts read from here
  cmd-agent update off|on                     forbid CMD to update this agent from the hub
  cmd-agent disks                             the disks, those behind a RAID controller too (--check prints them)
  cmd-agent power                             one round of "is any power request waiting for this site"
  cmd-agent show
  cmd-agent sample                            this machine's own sources, into a file
  cmd-agent sample redfish://10.0.0.9 root    a BMC: the service root and the trees under it
  cmd-agent sample snmp://10.0.0.2 public     a switch, a UPS, a PDU: the standard trees and the vendor's
  cmd-agent version

A sample is for adding iron CMD has never seen: it writes down what the sources say, masks serial numbers,
addresses and names (--raw keeps them), and changes nothing on the device.

Settings: `+defaultConfigFile+`
`)
}
