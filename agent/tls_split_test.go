package main

import (
	"os"
	"path/filepath"
	"testing"
)

// S3 of the 2026-12-18 review: one switch used to turn off the certificate check for the BMCs and for the
// hub at once, so a collector that read a self-signed BMC sent its token to the hub unchecked.

func TestBMCInsecureFollowsTheHubSwitchWhenLeftOut(t *testing.T) {
	t.Setenv("CMD_AGENT_INSECURE", "1")
	t.Setenv("CMD_BMC_INSECURE", "")
	cfg, err := loadConfig(filepath.Join(t.TempDir(), "none"))
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Insecure || !cfg.BMCInsecure {
		t.Fatalf("left out, the BMC switch should follow the hub's: hub=%v bmc=%v", cfg.Insecure, cfg.BMCInsecure)
	}
}

func TestBMCsCanBeUncheckedWhileTheHubIsChecked(t *testing.T) {
	t.Setenv("CMD_AGENT_INSECURE", "0")
	t.Setenv("CMD_BMC_INSECURE", "1")
	cfg, err := loadConfig(filepath.Join(t.TempDir(), "none"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Insecure || !cfg.BMCInsecure {
		t.Fatalf("hub=%v bmc=%v, want hub checked and BMCs not", cfg.Insecure, cfg.BMCInsecure)
	}
	if transport(cfg, cfg.HubURL).TLSClientConfig.InsecureSkipVerify {
		t.Fatal("the hub must stay checked when only the BMC switch is on")
	}
}

func TestTheAgentListenerIsCheckedEvenWithTheHubSwitchOn(t *testing.T) {
	dir := t.TempDir()
	ca := filepath.Join(dir, "hub-ca.crt")
	if err := os.WriteFile(ca, []byte(testCAPEM), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{HubURL: "https://hub.example:48000", AgentURL: "https://hub.example:48443", CaFile: ca, Insecure: true,
		CertFile: filepath.Join(dir, "none.crt"), KeyFile: filepath.Join(dir, "none.key"), AgentURLFile: filepath.Join(dir, "none")}
	if transport(cfg, cfg.AgentURL).TLSClientConfig.InsecureSkipVerify {
		t.Fatal("the agents' listener has a certificate of the hub's CA and must always be checked")
	}
	if !transport(cfg, cfg.HubURL).TLSClientConfig.InsecureSkipVerify {
		t.Fatal("the ordinary address keeps following CMD_AGENT_INSECURE")
	}
}

// any valid certificate will do: only that the pool can be built from it matters here
const testCAPEM = `-----BEGIN CERTIFICATE-----
MIIBeTCCAR+gAwIBAgIUUN/2s8WDcl+JyvOqDnWDekk7q70wCgYIKoZIzj0EAwIw
EjEQMA4GA1UEAwwHdGVzdC1jYTAeFw0yNjEyMTgxNDU0NDVaFw0zNjEyMTUxNDU0
NDVaMBIxEDAOBgNVBAMMB3Rlc3QtY2EwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNC
AARZFp8B6kKQpi5uUB1atRI0/bLr1IXPpXF7o0PSiTa0e1g3nQr3jg6dHkCb4D5B
JXIzkcNXqTOCvF/TAdO9DhIro1MwUTAdBgNVHQ4EFgQUSl8ow7u6vS+oW/GhI2oX
LcplK9YwHwYDVR0jBBgwFoAUSl8ow7u6vS+oW/GhI2oXLcplK9YwDwYDVR0TAQH/
BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiEAqxRUYe9fQG4DawTKa99yjrC8i5Kk
HZTmRaOOP91AofkCIDWjU7fIeHz119HVcvGoTghAfUCF4secY2KJ3MxLd/P+
-----END CERTIFICATE-----`
