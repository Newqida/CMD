package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// What this server writes for WireGuard. The one thing worth a test is the route: the tunnel must carry
// the hub's address and nothing more, or every other connection on the machine is pulled into it.
func TestVPNConfigRoutesOnlyTheHub(t *testing.T) {
	cfg := vpnConfig(&vpnGrant{
		Address:      "10.77.0.5",
		PrivateKey:   "cGVlci1wcml2YXRlLWtleS1iYXNlNjQtcGFkZGluZw=",
		HubPublicKey: "aHViLXB1YmxpYy1rZXktYmFzZTY0LXBhZGRpbmdnZw=",
		HubAddress:   "10.77.0.1",
		Endpoint:     "cmd.example.com:48400",
	})
	for _, want := range []string{
		"Address = 10.77.0.5/32",
		"AllowedIPs = 10.77.0.1/32",
		"Endpoint = cmd.example.com:48400",
		"PersistentKeepalive = 25",
	} {
		if !strings.Contains(cfg, want) {
			t.Errorf("the configuration is missing %q:\n%s", want, cfg)
		}
	}
	if strings.Contains(cfg, "0.0.0.0/0") {
		t.Error("the tunnel must not take the default route — only the hub goes through it")
	}
}

func TestVPNGrantNeedsEveryPart(t *testing.T) {
	full := vpnGrant{Address: "10.77.0.5", PrivateKey: "k", HubPublicKey: "p", HubAddress: "10.77.0.1", Endpoint: "h:1"}
	if !full.complete() {
		t.Fatal("a complete grant was called incomplete")
	}
	var none *vpnGrant
	if none.complete() {
		t.Error("no grant at all is not a complete one")
	}
	// Each field on its own: a configuration missing any of them is one WireGuard cannot use, and writing
	// it would leave a file that looks like a working tunnel.
	for name, broken := range map[string]vpnGrant{
		"address":    {PrivateKey: "k", HubPublicKey: "p", HubAddress: "10.77.0.1", Endpoint: "h:1"},
		"privateKey": {Address: "10.77.0.5", HubPublicKey: "p", HubAddress: "10.77.0.1", Endpoint: "h:1"},
		"hubKey":     {Address: "10.77.0.5", PrivateKey: "k", HubAddress: "10.77.0.1", Endpoint: "h:1"},
		"hubAddress": {Address: "10.77.0.5", PrivateKey: "k", HubPublicKey: "p", Endpoint: "h:1"},
		"endpoint":   {Address: "10.77.0.5", PrivateKey: "k", HubPublicKey: "p", HubAddress: "10.77.0.1"},
	} {
		if broken.complete() {
			t.Errorf("a grant without %s was called complete", name)
		}
	}
}

func TestSaveVPNWritesPrivatelyAndReplaces(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("CMD_AGENT_WG_DIR", dir)
	path := filepath.Join(dir, "cmd0.conf")
	if err := os.WriteFile(path, []byte("an older tunnel\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	grant := &vpnGrant{Address: "10.77.0.5", PrivateKey: "a-key", HubPublicKey: "hub-key", HubAddress: "10.77.0.1", Endpoint: "cmd.example.com:48400"}
	if err := saveVPN(grant); err != nil {
		t.Fatalf("saving the tunnel failed: %v", err)
	}

	body, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(body), "an older tunnel") {
		t.Error("enrolling again must replace the configuration: the old key is no longer let in")
	}
	if !strings.Contains(string(body), "PrivateKey = a-key") {
		t.Error("the private key did not reach the configuration")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if mode := info.Mode().Perm(); mode != 0o600 {
		t.Errorf("the configuration holds a private key and must be 0600, not %o", mode)
	}
}

// An incomplete grant is not worth a file, and it is not worth stopping the enrolment over either.
func TestSaveVPNIgnoresAnIncompleteGrant(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("CMD_AGENT_WG_DIR", dir)
	if err := saveVPN(&vpnGrant{Address: "10.77.0.5"}); err != nil {
		t.Fatalf("an incomplete grant must not be an error: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "cmd0.conf")); !os.IsNotExist(err) {
		t.Error("a configuration was written from a grant that cannot work")
	}
}
