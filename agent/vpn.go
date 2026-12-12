package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// The private link to the hub (INSTALL.md, "A private link to agents").
//
// The hub may hand this server a place in its tunnel at enrolment, in the same answer as the client
// certificate. What arrives is a private key, an address, and where to dial. This file writes that out as
// a WireGuard configuration and, if WireGuard is installed here, brings it up.
//
// Three rules the code keeps:
//   - the configuration is written 0600, and enrolling again replaces it: the hub has just put a new
//     public key in its own list, so whatever stood here is already of no use;
//   - nothing is installed on this machine to make it work: no WireGuard, no tunnel, and the agent says so
//     rather than pretending the link is up;
//   - a tunnel that cannot be brought up is not an enrolment failure. The server is enrolled, its calls go
//     over the address it already has, and the line saying so is printed where a person will see it.

type vpnGrant struct {
	Address      string `json:"address"`
	PrivateKey   string `json:"privateKey"`
	HubPublicKey string `json:"hubPublicKey"`
	HubAddress   string `json:"hubAddress"`
	Endpoint     string `json:"endpoint"`
}

func (g *vpnGrant) complete() bool {
	return g != nil && g.Address != "" && g.PrivateKey != "" && g.HubPublicKey != "" && g.Endpoint != "" && g.HubAddress != ""
}

// The interface is named for CMD rather than wg0: a server may already have a wg0 of its own, and taking
// that name would be the kind of surprise nobody forgives.
const vpnInterface = "cmd0"

func vpnConfigPath() string {
	if dir := os.Getenv("CMD_AGENT_WG_DIR"); dir != "" {
		return filepath.Join(dir, vpnInterface+".conf")
	}
	return filepath.Join("/etc/wireguard", vpnInterface+".conf")
}

// AllowedIPs is the hub's single address: this tunnel carries the agent's calls to CMD and nothing else,
// so no other traffic on this server is pulled into it.
func vpnConfig(g *vpnGrant) string {
	return strings.Join([]string{
		"# The private link to CMD. Written by the agent at enrolment.",
		"# Only the hub is routed through it: nothing else on this machine is affected.",
		"[Interface]",
		"Address = " + g.Address + "/32",
		"PrivateKey = " + g.PrivateKey,
		"",
		"[Peer]",
		"PublicKey = " + g.HubPublicKey,
		"Endpoint = " + g.Endpoint,
		"AllowedIPs = " + g.HubAddress + "/32",
		"PersistentKeepalive = 25",
		"",
	}, "\n")
}

// saveVPN writes the configuration and brings the tunnel up when it can. The returned error is for a
// failure that is worth stopping on — a file that cannot be written; everything else is a printed line.
func saveVPN(g *vpnGrant) error {
	if !g.complete() {
		fmt.Println("private link: the hub sent an incomplete configuration — carrying on without a tunnel")
		return nil
	}
	path := vpnConfigPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("the tunnel folder could not be made: %w", err)
	}
	if err := os.WriteFile(path, []byte(vpnConfig(g)), 0o600); err != nil {
		return fmt.Errorf("the tunnel configuration could not be written: %w", err)
	}
	fmt.Printf("private link: configuration in %s; CMD is %s inside the tunnel\n", path, g.HubAddress)

	if _, err := exec.LookPath("wg-quick"); err != nil {
		fmt.Println("private link: wireguard-tools is not installed here — install it and run: wg-quick up " + vpnInterface)
		return nil
	}
	if out, err := exec.Command("wg-quick", "up", vpnInterface).CombinedOutput(); err != nil {
		fmt.Printf("private link: could not bring %s up (%v) — the agent works over its usual address\n%s\n",
			vpnInterface, err, strings.TrimSpace(string(out)))
		return nil
	}
	fmt.Printf("private link: %s is up\n", vpnInterface)
	if _, err := exec.LookPath("systemctl"); err == nil {
		if out, err := exec.Command("systemctl", "enable", "wg-quick@"+vpnInterface).CombinedOutput(); err != nil {
			fmt.Printf("private link: it is up, but will not come back after a reboot (%v)\n%s\n", err, strings.TrimSpace(string(out)))
		} else {
			fmt.Println("private link: enabled at boot (wg-quick@" + vpnInterface + ")")
		}
	}
	return nil
}
