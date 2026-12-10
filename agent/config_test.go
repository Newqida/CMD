package main

import (
	"os"
	"path/filepath"
	"testing"
)

// A packaged install writes no settings file: the hub address is learnt at enrolment and remembered beside
// the token. These tests pin down who wins when more than one place says a hub, because getting that order
// wrong would silently move a server to another hub.

func writeHubFile(t *testing.T, url string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "hub")
	if err := os.WriteFile(path, []byte(url+"\n"), 0o640); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestTheRememberedHubIsUsedWhenNothingElseSaysOne(t *testing.T) {
	t.Setenv("CMD_HUB_URL", "")
	t.Setenv("CMD_AGENT_HUB_FILE", writeHubFile(t, "https://cmd.example.com/"))

	cfg, err := loadConfig(filepath.Join(t.TempDir(), "no-such-settings"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.HubURL != "https://cmd.example.com" {
		t.Fatalf("hub from the file: got %q", cfg.HubURL)
	}
	if err := cfg.requireHub(); err != nil {
		t.Fatalf("a remembered hub should be enough: %v", err)
	}
}

func TestTheEnvironmentBeatsTheRememberedHub(t *testing.T) {
	t.Setenv("CMD_HUB_URL", "https://new-hub.example.com")
	t.Setenv("CMD_AGENT_HUB_FILE", writeHubFile(t, "https://old-hub.example.com"))

	cfg, err := loadConfig(filepath.Join(t.TempDir(), "no-such-settings"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.HubURL != "https://new-hub.example.com" {
		t.Fatalf("moving a server should be done where an admin expects: got %q", cfg.HubURL)
	}
}

func TestWithNoHubAnywhereItSaysSo(t *testing.T) {
	t.Setenv("CMD_HUB_URL", "")
	t.Setenv("CMD_AGENT_HUB_FILE", filepath.Join(t.TempDir(), "never-written"))

	cfg, err := loadConfig(filepath.Join(t.TempDir(), "no-such-settings"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.HubURL != "" {
		t.Fatalf("nothing said a hub, yet one appeared: %q", cfg.HubURL)
	}
	if err := cfg.requireHub(); err == nil {
		t.Fatal("a missing hub must be an error, not a guess")
	}
}

func TestEnrolmentWritesTheHubDownOnlyOnce(t *testing.T) {
	dir := t.TempDir()
	cfg := &Config{HubURL: "https://cmd.example.com", HubFile: filepath.Join(dir, "sub", "hub")}
	if err := rememberHub(cfg); err != nil {
		t.Fatal(err)
	}
	if got := rememberedHub(cfg.HubFile); got != "https://cmd.example.com" {
		t.Fatalf("what was written is not what is read back: %q", got)
	}
	// nothing to write down is not a failure: a hub set only in the settings file stays there
	empty := &Config{HubFile: filepath.Join(dir, "unused")}
	if err := rememberHub(empty); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(empty.HubFile); !os.IsNotExist(err) {
		t.Fatal("an empty hub should leave no file behind")
	}
}
