package main

// An update asked for in CMD (Settings → Agents). The hub cannot reach this machine and sends it nothing to run: it says
// in the answer to an ordinary report which set of files it would like to see here. This program leaves a note of that,
// and systemd starts cmd-agent-update (update.sh) — the same command an administrator types, with the same checks.
//
// Whoever may write to the hub decides what that is, so the word counts only over a connection whose other end has
// proved to be this server's hub, and not at all where the machine's administrator said no: `cmd-agent update off`.

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const updateSetting = "CMD_AGENT_REMOTE_UPDATE"

var revisionName = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z.-]{0,63}$`)

func updateNote(cfg *Config) string { return filepath.Join(stateDir(cfg), "update-asked") }

// provenHub: the other end shows a certificate this server can check.
func provenHub(cfg *Config) bool {
	return strings.HasPrefix(postURL(cfg, disksPath), "https://") && (identity(cfg) != nil || !cfg.Insecure)
}

// noteUpdate takes the hub's wish. An empty one, or the set that is here already, is none.
func noteUpdate(cfg *Config, want string) {
	if !revisionName.MatchString(want) || want == installedRevision(cfg) || !provenHub(cfg) || !allowedHere(cfg, updateSetting) {
		return
	}
	if _, err := os.Stat(updateNote(cfg)); err == nil {
		return // said already; the updater takes the note away when it starts
	}
	_ = os.WriteFile(updateNote(cfg), []byte(want+"\n"), 0o600)
}
