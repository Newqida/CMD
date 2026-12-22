package main

// Platform — how the hub learns to read and drive this machine's own Proxmox.
//
// The agent never opens anything for the hub. On a Proxmox host the installer may (its owner is asked):
// it makes a role and an API token for CMD, lets 8006 in from the hub's tunnel address only, and leaves
// what the hub needs in pve-platform.json beside the token. This file carries that to the hub, once, over
// the client certificate — a token for someone's hypervisor is not something to send on a bearer token
// alone. After that the hub dials 8006 through the tunnel, verifying the node against its own CA.
//
// Sent again only when the file changes (a token was re-made), never on every snapshot.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// What the installer writes. Kept in the agent's own state directory, mode 0600.
type platformFile struct {
	Node    string `json:"node"`
	TokenID string `json:"tokenId"`
	Secret  string `json:"secret"`
	// the node's cluster CA (/etc/pve/pve-root-ca.pem): the hub trusts this machine's certificate through it
	CA string `json:"ca"`
}

func platformPath(cfg *Config) string {
	return filepath.Join(filepath.Dir(cfg.TokenFile), "pve-platform.json")
}
func platformSentPath(cfg *Config) string {
	return filepath.Join(filepath.Dir(cfg.TokenFile), "pve-platform.sent")
}

// readPlatform: nil when there is nothing to send (no file — the owner said no, or this is no Proxmox).
func readPlatform(path string) (*platformFile, []byte, error) {
	raw, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	var p platformFile
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, nil, fmt.Errorf("%s is not valid JSON: %w", path, err)
	}
	p.Node, p.TokenID = strings.TrimSpace(p.Node), strings.TrimSpace(p.TokenID)
	if p.Node == "" || p.TokenID == "" || p.Secret == "" || !strings.Contains(p.CA, "BEGIN CERTIFICATE") {
		return nil, nil, fmt.Errorf("%s is incomplete: node, tokenId, secret and ca are all needed", path)
	}
	return &p, raw, nil
}

func digest(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }

// sendPlatform hands the connection over when it is new or changed. Quiet when there is nothing to do.
func sendPlatform(cfg *Config, token string) error {
	p, raw, err := readPlatform(platformPath(cfg))
	if err != nil || p == nil {
		return err
	}
	sum := digest(raw)
	if prev, _ := os.ReadFile(platformSentPath(cfg)); strings.TrimSpace(string(prev)) == sum {
		return nil
	}
	// the certificate, not the token: without an identity this waits until the agent has one
	if identity(cfg) == nil {
		return fmt.Errorf("the Proxmox connection waits for this agent's client certificate")
	}
	body, err := json.Marshal(p)
	if err != nil {
		return err
	}
	status, reply, err := post(cfg, "/api/agent/platform", token, body)
	if err != nil {
		return err
	}
	if status/100 != 2 {
		return fmt.Errorf("the hub refused the Proxmox connection (%d): %s", status, reason(string(reply)))
	}
	return os.WriteFile(platformSentPath(cfg), []byte(sum+"\n"), 0o600)
}
