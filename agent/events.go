package main

// What changed on this server, and when (platform/protocols.md: «важен момент, а не было/стало»).
//
// The snapshot says what the server is now. An hourly snapshot can say a disk is gone; only an event can
// say it went at 03:40 while the one before it went at 03:12 — a dead disk and a dying backplane look the
// same in a snapshot and nothing alike in a history.
//
// So the agent keeps the last snapshot it managed to send and compares the next one against it. The
// comparison happens here, on the server, for one reason: the moment belongs to the machine the thing
// happened on, not to the hour the hub happened to hear about it.
//
// Events have a queue of their own, next to the snapshot queue: a hub that was down loses none of them.

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

const (
	eventsPath = "/api/agent/events"
	// a batch large enough for a shelf of disks disappearing at once, small enough never to need thought
	maxEventBatch = 200
)

// Event is one thing that happened, as the hub stores it (app/src/lib/agentEvents.ts).
type Event struct {
	At       string            `json:"at"`
	Kind     string            `json:"kind"`
	Severity string            `json:"severity"`
	Subject  string            `json:"subject"`
	Detail   map[string]string `json:"detail,omitempty"`
}

// diffSnapshots is the whole of the agent's judgement: what differs between the last snapshot sent and the
// one about to be sent. The first snapshot of a server's life produces nothing — everything would be "new",
// which is noise, and the snapshot itself already says what is there.
func diffSnapshots(old, now *Snapshot) []Event {
	if old == nil || now == nil {
		return nil
	}
	at := now.CapturedAt
	if at == "" {
		at = time.Now().UTC().Format(time.RFC3339)
	}
	events := []Event{}
	events = append(events, diskEvents(old, now, at)...)
	events = append(events, interfaceEvents(old, now, at)...)
	events = append(events, chassisEvents(old, now, at)...)
	if len(events) > maxEventBatch {
		events = events[:maxEventBatch]
	}
	return events
}

// diskKey is what makes a disk the same disk across two readings: its serial, else its WWN, else its name.
// Names move (sda becomes sdb when a controller re-enumerates), so a name is the last resort, not the first.
func diskKey(d Disk) string {
	switch {
	case d.Serial != "":
		return "serial:" + d.Serial
	case d.WWN != "":
		return "wwn:" + d.WWN
	default:
		return "name:" + d.Name
	}
}

func diskEvents(old, now *Snapshot, at string) []Event {
	before := map[string]Disk{}
	for _, d := range old.Disks {
		before[diskKey(d)] = d
	}
	after := map[string]Disk{}
	for _, d := range now.Disks {
		after[diskKey(d)] = d
	}

	// The disks behind a RAID controller come from a tool that may not have answered this once, and from an agent that
	// did not read them before: all of them gone, or all of them new, says so and not that hands were in the server.
	raidBefore, raidNow := behindController(old.Disks), behindController(now.Disks)

	events := []Event{}
	for key, was := range before {
		is, still := after[key]
		if !still && was.Raid != "" && !raidNow {
			continue
		}
		if !still {
			events = append(events, Event{
				At: at, Kind: "disk-gone", Severity: "bad", Subject: was.Name,
				Detail: diskDetail(was, nil),
			})
			continue
		}
		// health is only ever compared when both readings have it: smartctl missing for one run is not a
		// disk getting better, and saying so would teach people to ignore these lines
		if was.Health != "" && is.Health != "" && was.Health != is.Health {
			events = append(events, Event{
				At: at, Kind: "disk-health", Severity: healthSeverity(is.Health), Subject: is.Name,
				Detail: diskDetail(is, map[string]string{"from": was.Health, "to": is.Health}),
			})
		}
	}
	for key, is := range after {
		if _, had := before[key]; !had && (is.Raid == "" || raidBefore) {
			events = append(events, Event{
				At: at, Kind: "disk-new", Severity: "info", Subject: is.Name,
				Detail: diskDetail(is, nil),
			})
		}
	}
	return events
}

func behindController(list []Disk) bool {
	for _, d := range list {
		if d.Raid != "" {
			return true
		}
	}
	return false
}

func diskDetail(d Disk, extra map[string]string) map[string]string {
	detail := map[string]string{}
	add(detail, "model", d.Model)
	add(detail, "serial", d.Serial)
	add(detail, "wwn", d.WWN)
	add(detail, "health", d.Health)
	if d.SizeBytes > 0 {
		detail["sizeBytes"] = fmt.Sprintf("%d", d.SizeBytes)
	}
	for k, v := range extra {
		add(detail, k, v)
	}
	if len(detail) == 0 {
		return nil
	}
	return detail
}

func healthSeverity(health string) string {
	switch health {
	case "ok":
		return "info"
	case "warn":
		return "warn"
	default:
		return "bad"
	}
}

// interfaceEvents: a card that vanished, a card that appeared, and a link that went up or down. The MAC is
// the identity — a name changes with a driver or a slot, a MAC is the card.
func interfaceEvents(old, now *Snapshot, at string) []Event {
	key := func(i Interface) string {
		if i.MAC != "" {
			return "mac:" + i.MAC
		}
		return "name:" + i.Name
	}
	before := map[string]Interface{}
	for _, i := range old.Interfaces {
		before[key(i)] = i
	}
	after := map[string]Interface{}
	for _, i := range now.Interfaces {
		after[key(i)] = i
	}

	events := []Event{}
	for k, was := range before {
		is, still := after[k]
		if !still {
			events = append(events, Event{
				At: at, Kind: "nic-gone", Severity: "warn", Subject: was.Name,
				Detail: map[string]string{"mac": was.MAC},
			})
			continue
		}
		if was.State == is.State || was.State == "" || is.State == "" {
			continue
		}
		// only up and down are worth an event; "unknown" is what a virtual interface says about itself
		switch is.State {
		case "up":
			events = append(events, Event{At: at, Kind: "link-up", Severity: "info", Subject: is.Name,
				Detail: map[string]string{"mac": is.MAC, "from": was.State, "to": is.State}})
		case "down":
			events = append(events, Event{At: at, Kind: "link-down", Severity: "warn", Subject: is.Name,
				Detail: map[string]string{"mac": is.MAC, "from": was.State, "to": is.State}})
		}
	}
	for k, is := range after {
		if _, had := before[k]; !had {
			events = append(events, Event{
				At: at, Kind: "nic-new", Severity: "info", Subject: is.Name,
				Detail: map[string]string{"mac": is.MAC, "state": is.State},
			})
		}
	}
	return events
}

// chassisEvents: the firmware now describes a different machine. Either the board was replaced or this
// hostname moved to other iron — both are things somebody wants to know happened, and when.
func chassisEvents(old, now *Snapshot, at string) []Event {
	was, is := old.System, now.System
	if was.Serial == is.Serial && was.UUID == is.UUID && was.Model == is.Model {
		return nil
	}
	// a field that was empty and now has a value is dmidecode finally being installed, not new iron
	changed := func(a, b string) bool { return a != "" && b != "" && a != b }
	if !changed(was.Serial, is.Serial) && !changed(was.UUID, is.UUID) && !changed(was.Model, is.Model) {
		return nil
	}
	detail := map[string]string{}
	add(detail, "fromModel", was.Model)
	add(detail, "toModel", is.Model)
	add(detail, "fromSerial", was.Serial)
	add(detail, "toSerial", is.Serial)
	subject := is.Model
	if subject == "" {
		subject = now.Host.Hostname
	}
	return []Event{{At: at, Kind: "chassis-changed", Severity: "warn", Subject: subject, Detail: detail}}
}

func add(m map[string]string, key, value string) {
	if value != "" {
		m[key] = value
	}
}

// --- the last snapshot sent, and the events' own queue -------------------------------------------------

func lastSnapshot(cfg *Config) *Snapshot {
	raw, err := os.ReadFile(cfg.LastSnapshotFile)
	if err != nil {
		return nil
	}
	var snap Snapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		return nil
	}
	return &snap
}

// saveLastSnapshot remembers what the hub has been told. Written only after a successful send: if the send
// failed, the next run must still compare against the last snapshot the hub actually knows about.
func saveLastSnapshot(cfg *Config, body []byte) {
	if err := os.MkdirAll(filepath.Dir(cfg.LastSnapshotFile), 0o700); err != nil {
		return
	}
	_ = os.WriteFile(cfg.LastSnapshotFile, body, 0o600)
}

func eventSpoolDir(cfg *Config) string { return filepath.Join(cfg.SpoolDir, "events") }

// sendEvents pushes a batch, and keeps it on disk when the hub cannot be reached. A refusal (4xx) is final
// and the batch is dropped: a hub that will never take these events would otherwise be asked for ever.
func sendEvents(cfg *Config, token string, events []Event) error {
	if len(events) == 0 {
		return nil
	}
	body, err := json.Marshal(map[string]any{"events": events})
	if err != nil {
		return err
	}
	if err := sendEventBody(cfg, token, body); err != nil {
		var refused *refusedError
		if errors.As(err, &refused) {
			return err
		}
		if spoolErr := spoolAdd(eventSpoolDir(cfg), body); spoolErr != nil {
			return fmt.Errorf("%v; and it could not be spooled either: %v", err, spoolErr)
		}
		return fmt.Errorf("%v — kept in %s, it will be sent when the hub answers again", err, eventSpoolDir(cfg))
	}
	return nil
}

func sendEventBody(cfg *Config, token string, body []byte) error {
	status, reply, err := post(cfg, eventsPath, token, body)
	if err != nil {
		return err
	}
	if status/100 == 4 {
		return &refusedError{fmt.Sprintf("the hub refused the events (HTTP %d: %s)", status, string(reply))}
	}
	if status/100 != 2 {
		return fmt.Errorf("the hub could not take the events (HTTP %d)", status)
	}
	return nil
}
