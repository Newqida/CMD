package main

// Capturing a sample: everything one machine, BMC or box is willing to say, into a file.
//
// Stage 0 of the platform plan asks for this so that foreign models can be added without the iron in the
// room. CMD reads a handful of fields from each source; when a vendor keeps the amps, the battery charge or
// the drive list somewhere else, the only way to find out today is to have that device. A sample is the way
// out: whoever owns the device runs one command, and the file says where everything is.
//
// Three rules make it a tool somebody will actually use:
//   - it never writes anywhere but the file it is told about, and it changes nothing on the device;
//   - every source is listed even when it said nothing, with the reason — absent, refused, empty. A
//     missing section must never be read as "this device does not have that";
//   - identity is masked by default (redact.go), because a sample is meant to be sent to somebody.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const sampleFormat = 1

type Sample struct {
	Sample       int            `json:"sample"`
	CapturedAt   string         `json:"capturedAt"`
	AgentVersion string         `json:"agentVersion"`
	Kind         string         `json:"kind"`
	Target       string         `json:"target"`
	Redacted     bool           `json:"redacted"`
	Sources      []SampleSource `json:"sources"`
}

// SampleSource is one question asked of the device and what came back. Status tells a reader which kind of
// nothing an empty source is.
type SampleSource struct {
	Name   string          `json:"name"`
	Status string          `json:"status"` // ok | empty | missing | refused | failed
	Note   string          `json:"note,omitempty"`
	Text   string          `json:"text,omitempty"`
	JSON   json.RawMessage `json:"json,omitempty"`
	Values []NamedValue    `json:"values,omitempty"`
}

func okSource(name string) SampleSource    { return SampleSource{Name: name, Status: "ok"} }
func emptySource(name string) SampleSource { return SampleSource{Name: name, Status: "empty"} }
func missingSource(name, why string) SampleSource {
	return SampleSource{Name: name, Status: "missing", Note: why}
}
func failedSource(name string, err error) SampleSource {
	return SampleSource{Name: name, Status: "failed", Note: err.Error()}
}

// captureSample is the whole command: work out what is being sampled, ask it everything, mask the identity
// and write the file.
func captureSample(cfg *Config, args []string, out string, raw bool) error {
	target, err := sampleTarget(args)
	if err != nil {
		return err
	}

	var sources []SampleSource
	switch target.scheme {
	case schemeRedfish:
		who := target.who
		if who == "" {
			who = cfg.CollectUser
		}
		password, err := collectPassword(cfg)
		if err != nil {
			return err
		}
		sources = redfishSample(target.host, who, password, cfg.BMCInsecure)
	case schemeSNMP:
		community := target.who
		if community == "" {
			community = cfg.CollectCommunity
		}
		if community == "" {
			community = defaultCommunity
		}
		sources = snmpSample(target.host, community)
	case schemeWindows:
		if target.host == "" {
			sources = localSources()
		} else {
			who := target.who
			if who == "" {
				who = cfg.CollectUser
			}
			password, err := collectPassword(cfg)
			if err != nil {
				return err
			}
			sources = remoteWindowsSample(target.host, who, password)
		}
	}

	kind := string(target.scheme)
	if target.host == "" {
		kind = "local"
	}
	shown := target.host
	if shown == "" {
		shown = "this machine"
	}
	sample := Sample{
		Sample:       sampleFormat,
		CapturedAt:   time.Now().UTC().Format(time.RFC3339),
		AgentVersion: version,
		Kind:         kind,
		Target:       shown,
		Redacted:     !raw,
		Sources:      sources,
	}
	if !raw {
		sample.Target = mask(shown)
		if target.host == "" {
			sample.Target = "this machine"
		}
		sample.Sources = redactSources(sample.Sources)
	}

	path := out
	if path == "" {
		path = defaultSampleName(kind)
	}
	if err := writeSample(path, sample); err != nil {
		return err
	}
	report(path, sample, raw)
	return nil
}

// sampleTarget reads the one target from the command line, in exactly the syntax the targets file uses
// (targets.go) — one thing to learn, not two. No target at all means this machine.
func sampleTarget(args []string) (collectTarget, error) {
	line := strings.TrimSpace(strings.Join(args, " "))
	if line == "" {
		return collectTarget{scheme: schemeWindows}, nil
	}
	// A sample file describes one device, so a third word is a mistake, not something to ignore quietly:
	// somebody meant to sample two boxes and would have got a file about one of them.
	if fields := strings.Fields(line); len(fields) > 2 {
		return collectTarget{}, fmt.Errorf("one target at a time: an address and, if it needs one, the account or community — got %d words", len(fields))
	}
	targets, err := parseTargets(bufio.NewScanner(strings.NewReader(line)))
	if err != nil {
		return collectTarget{}, err
	}
	if len(targets) != 1 {
		return collectTarget{}, fmt.Errorf("one target at a time, e.g. redfish://10.0.0.9 root")
	}
	return targets[0], nil
}

func redactSources(sources []SampleSource) []SampleSource {
	out := make([]SampleSource, 0, len(sources))
	for _, s := range sources {
		clean := SampleSource{Name: s.Name, Status: s.Status, Note: redactAddresses(s.Note)}
		if s.Text != "" {
			clean.Text = redactText(s.Text)
		}
		if len(s.JSON) > 0 {
			clean.JSON = redactJSON(s.JSON)
		}
		if len(s.Values) > 0 {
			clean.Values = redactValues(s.Values)
		}
		out = append(out, clean)
	}
	return out
}

func defaultSampleName(kind string) string {
	return fmt.Sprintf("cmd-sample-%s-%s.json", kind, time.Now().UTC().Format("20060102-150405"))
}

// writeSample writes the file for its owner's eyes only (0600) and refuses to overwrite: a sample taken
// from one device must never quietly replace the one taken from another.
func writeSample(path string, sample Sample) error {
	if _, err := os.Stat(path); err == nil {
		return fmt.Errorf("%s exists already — give --out another name", path)
	}
	body, err := json.MarshalIndent(sample, "", "  ")
	if err != nil {
		return err
	}
	if dir := filepath.Dir(path); dir != "." {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return err
		}
	}
	return os.WriteFile(path, append(body, '\n'), 0o600)
}

func report(path string, sample Sample, raw bool) {
	ok, quiet := 0, 0
	for _, s := range sample.Sources {
		if s.Status == "ok" {
			ok++
		} else {
			quiet++
		}
	}
	fmt.Printf("%s: %d sources answered, %d did not (every one is listed with the reason)\n", path, ok, quiet)
	if raw {
		fmt.Println("taken with --raw: serial numbers, addresses and names are IN this file — do not send it on")
		return
	}
	fmt.Println("serial numbers, addresses and names are masked; the fields and the structure are not")
}
