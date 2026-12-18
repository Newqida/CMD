package main

import (
	"os"
	"path/filepath"
	"strings"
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

// A settings file left behind by an earlier install used to decide where an agent reports, whatever
// the enrolment had just agreed with the hub. Enrolling now brings that one line into line — and
// leaves every other line, and the file's mode, exactly as the admin had them.
func TestAlignConfiguredHub(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "cmd-agent")
	const before = "# CMD agent\nCMD_HUB_URL=https://old-hub.example.com\nCMD_AGENT_INTERVAL=600\n"
	if err := os.WriteFile(path, []byte(before), 0o600); err != nil {
		t.Fatal(err)
	}

	old, err := alignConfiguredHub(path, "https://new-hub.example.com")
	if err != nil {
		t.Fatalf("aligning failed: %v", err)
	}
	if old != "https://old-hub.example.com" {
		t.Errorf("the replaced address was not reported back: %q", old)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	got := string(raw)
	if !strings.Contains(got, "CMD_HUB_URL=https://new-hub.example.com\n") {
		t.Errorf("the new hub is not in the file:\n%s", got)
	}
	if strings.Contains(got, "old-hub") {
		t.Errorf("the old hub is still in the file:\n%s", got)
	}
	for _, keep := range []string{"# CMD agent\n", "CMD_AGENT_INTERVAL=600\n"} {
		if !strings.Contains(got, keep) {
			t.Errorf("%q was lost — only the hub line may change:\n%s", keep, got)
		}
	}
	if info, err := os.Stat(path); err != nil {
		t.Fatal(err)
	} else if info.Mode().Perm() != 0o600 {
		t.Errorf("the file's mode changed to %v", info.Mode().Perm())
	}

	// nothing to do: the file already says it, so nothing is reported and nothing is written
	if old, err := alignConfiguredHub(path, "https://new-hub.example.com"); err != nil || old != "" {
		t.Errorf("a file that already matches should be left alone, got %q (%v)", old, err)
	}

	// a file that never carried the address is not given one: the remembered hub is for that
	plain := filepath.Join(dir, "plain")
	if err := os.WriteFile(plain, []byte("CMD_AGENT_INTERVAL=600\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if old, err := alignConfiguredHub(plain, "https://new-hub.example.com"); err != nil || old != "" {
		t.Errorf("a file without CMD_HUB_URL should be left alone, got %q (%v)", old, err)
	}
	if raw, _ := os.ReadFile(plain); strings.Contains(string(raw), "CMD_HUB_URL") {
		t.Errorf("a hub line was added to a file that had none: %s", raw)
	}

	// a packaged install has no settings file at all, and that is not a failure
	if old, err := alignConfiguredHub(filepath.Join(dir, "absent"), "https://new-hub.example.com"); err != nil || old != "" {
		t.Errorf("a missing settings file should be quiet, got %q (%v)", old, err)
	}
}

// The private link is taken when the hub offers it, and only an explicit setting turns it down: the machine
// CMD runs on enrols with CMD_AGENT_VPN=0, and any other server must not lose its tunnel to a missing line.
func TestThePrivateLinkIsOnUnlessTurnedOff(t *testing.T) {
	settings := filepath.Join(t.TempDir(), "no-such-settings")
	for _, c := range []struct {
		value string
		want  bool
	}{{"", true}, {"0", false}, {"off", false}, {"1", true}} {
		t.Setenv("CMD_AGENT_VPN", c.value)
		cfg, err := loadConfig(settings)
		if err != nil {
			t.Fatal(err)
		}
		if cfg.VPN != c.want {
			t.Errorf("CMD_AGENT_VPN=%q: tunnel %v, want %v", c.value, cfg.VPN, c.want)
		}
	}
}
