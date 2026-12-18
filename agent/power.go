package main

// Power — the one thing a CMD agent does that it was not asked to do by its own machine.
//
// Everywhere else this agent only reports. Here it carries out an action, and that is why the conditions
// are deliberately awkward:
//
//   - This machine's own administrator sets CMD_AGENT_POWER=on. Without it the agent never asks the hub
//     whether anything is waiting, so nothing the hub says can reach it. A package installed and left
//     alone stays report-only, which is what its description promises.
//   - The hub only hands out a row to a collector it granted power to, and only when the call carried the
//     client certificate as well as the token (lib/powerTasks.ts).
//   - The target has to be a BMC THIS collector already reads: a row naming anything else is refused and
//     reported as refused. So a hub that is taken over cannot use a collector as a way to reach addresses
//     nobody ever pointed it at.
//
// What can be asked is narrow on purpose: off, restart, on. No firmware, no boot order, no console.

import (
	"crypto/tls"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"
)

// What the hub answers with when something is waiting.
type powerTask struct {
	ID     string `json:"id"`
	Target string `json:"target"`
	Action string `json:"action"`
}

// Redfish names for what a person asked for. GracefulShutdown and GracefulRestart ask the operating system
// first, which is the difference between a clean stop and a disk check on the way back up.
var resetTypes = map[string]string{
	"off":     "GracefulShutdown",
	"restart": "GracefulRestart",
	"on":      "On",
}

func resetTypeFor(action string) (string, error) {
	t, ok := resetTypes[action]
	if !ok {
		return "", fmt.Errorf("unknown power action %q", action)
	}
	return t, nil
}

// powerOnce asks once whether anything is waiting, and carries out at most one row. Returns whether there
// was anything to do, so a loop knows whether to come back sooner.
func powerOnce(cfg *Config) (bool, error) {
	if !cfg.Power {
		return false, fmt.Errorf("power is off on this machine — set CMD_AGENT_POWER=on in the settings to allow it")
	}
	if err := cfg.requireHub(); err != nil {
		return false, err
	}
	token, err := readToken(cfg.TokenFile)
	if err != nil {
		return false, err
	}

	task, err := takePowerTask(cfg, token)
	if err != nil {
		return false, err
	}
	if task == nil {
		return false, nil
	}

	detail, cerr := carryOut(cfg, *task)
	if cerr != nil {
		detail = cerr.Error()
	}
	// the hub is told either way: a refusal nobody hears about looks exactly like an agent that is asleep
	if err := reportPowerTask(cfg, token, task.ID, cerr == nil, detail); err != nil {
		return true, fmt.Errorf("%s was carried out (%s) but the hub was not told: %w", task.Target, detail, err)
	}
	if cerr != nil {
		return true, fmt.Errorf("%s: %w", task.Target, cerr)
	}
	fmt.Printf("%s → %s: %s\n", task.Target, task.Action, detail)
	return true, nil
}

// powerLoop keeps asking on the interval. Started beside the snapshot loop, never instead of it.
func powerLoop(cfg *Config) {
	for {
		busy, err := powerOnce(cfg)
		if err != nil {
			fmt.Fprintf(os.Stderr, "cmd-agent: %v\n", err)
		}
		if busy {
			// a site being brought up has several rows in a row; no reason to wait out the interval
			continue
		}
		time.Sleep(cfg.PowerInterval)
	}
}

func takePowerTask(cfg *Config, token string) (*powerTask, error) {
	base := postURL(cfg, "/api/agent/power")
	req, err := http.NewRequest(http.MethodGet, base+"/api/agent/power", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "cmd-agent/"+version)
	req.Header.Set("Authorization", "Bearer "+token)
	client := &http.Client{Timeout: httpTimeout, Transport: transport(cfg, base)}
	res, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("the hub did not answer: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNoContent {
		return nil, nil
	}
	if res.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("the hub does not allow this agent to act on power — the invitation has to grant it")
	}
	if res.StatusCode/100 != 2 {
		return nil, fmt.Errorf("the hub answered %s to the power poll", res.Status)
	}
	var t powerTask
	if err := json.NewDecoder(res.Body).Decode(&t); err != nil {
		return nil, fmt.Errorf("the hub's answer could not be read: %w", err)
	}
	if t.ID == "" || t.Target == "" {
		return nil, fmt.Errorf("the hub sent a task with no id or no target")
	}
	return &t, nil
}

func reportPowerTask(cfg *Config, token, id string, ok bool, detail string) error {
	body, err := json.Marshal(map[string]any{"id": id, "ok": ok, "detail": detail})
	if err != nil {
		return err
	}
	status, reply, err := post(cfg, "/api/agent/power", token, body)
	if err != nil {
		return err
	}
	if status/100 != 2 {
		return fmt.Errorf("the hub refused the report (%d): %s", status, reason(string(reply)))
	}
	return nil
}

// carryOut does the thing, against a BMC this collector already reads.
func carryOut(cfg *Config, t powerTask) (string, error) {
	resetType, err := resetTypeFor(t.Action)
	if err != nil {
		return "", err
	}
	targets, err := readTargets(cfg.TargetsFile)
	if err != nil {
		return "", err
	}
	who, found := redfishTargetFor(targets, t.Target)
	if !found {
		// the refusal is the point: this collector acts only on what it was pointed at
		return "", fmt.Errorf("this collector does not read %s — refusing to touch it", t.Target)
	}
	if who == "" {
		who = cfg.CollectUser
	}
	password, err := collectPassword(cfg)
	if err != nil {
		return "", err
	}
	if err := redfishReset(t.Target, who, password, cfg.BMCInsecure, resetType); err != nil {
		return "", err
	}
	return "the BMC accepted " + resetType, nil
}

// redfishTargetFor finds the line that names this address, and says which account reads it. Only a
// redfish:// line counts: a switch answering SNMP is not a machine's power button.
func redfishTargetFor(targets []collectTarget, address string) (string, bool) {
	for _, t := range targets {
		if t.scheme == schemeRedfish && strings.EqualFold(t.host, address) {
			return t.who, true
		}
	}
	return "", false
}

// redfishReset asks the board itself. The system is the first one the BMC lists, the same one the
// inventory reads, so what is switched off is what the page showed.
func redfishReset(host, user, password string, insecure bool, resetType string) error {
	base := host
	if !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		base = "https://" + base
	}
	base = strings.TrimRight(base, "/")

	client := &http.Client{
		Timeout: redfishTimeout,
		// same rule as reading a BMC: it was born with a self-signed certificate (devices.go says why)
		Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: insecure}}, //nolint:gosec
	}

	var systems redfishCollection
	if err := redfishGet(client, base+"/redfish/v1/Systems", user, password, &systems); err != nil {
		return err
	}
	if len(systems.Members) == 0 {
		return fmt.Errorf("the BMC lists no system")
	}
	system := systems.Members[0].ID

	body, err := json.Marshal(map[string]string{"ResetType": resetType})
	if err != nil {
		return err
	}
	url := base + system + "/Actions/ComputerSystem.Reset"
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	if user != "" {
		req.SetBasicAuth(user, password)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("the BMC did not answer: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized {
		return fmt.Errorf("the BMC refused the account")
	}
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("the BMC answered %s to %s", res.Status, resetType)
	}
	return nil
}
