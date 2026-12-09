// cmd-agent — the CMD agent. It reports and nothing else: there is no code here that receives a command
// from the hub, so a security team can check that in the binary. Standard library only, no dependencies,
// built static (see build.sh), so it also runs on old distributions.
//
//	cmd-agent enrol --hub URL --token cmd-enrol-…   exchange a one-time token for this server's own
//	cmd-agent once                                  collect and send one snapshot (spools it when offline)
//	cmd-agent collect                               read the machines of this site that cannot report themselves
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

const version = "0.1.0"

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
	case "enrol", "once", "run", "show", "collect":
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
	if err := fs.Parse(rest); err != nil {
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
	case "run":
		return loop(cfg)
	}
	return nil
}

// loop sends a snapshot now and then on the interval. Failures are spooled, never fatal: a server that
// cannot reach the hub keeps collecting and catches up once the hub is back.
func loop(cfg *Config) error {
	for {
		if err := sendOnce(cfg); err != nil {
			fmt.Fprintf(os.Stderr, "cmd-agent: %v\n", err)
		}
		time.Sleep(cfg.Interval)
	}
}

func usage() {
	fmt.Fprint(os.Stderr, `cmd-agent `+version+` — reports this server to a CMD hub (report-only).

  cmd-agent enrol --hub https://cmd.example.com --token cmd-enrol-…
  cmd-agent once
  cmd-agent run
  cmd-agent collect
  cmd-agent show
  cmd-agent version

Settings: `+defaultConfigFile+`
`)
}
