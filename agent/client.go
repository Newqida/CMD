package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	httpTimeout  = 30 * time.Second
	maxReplyRead = 64 << 10
	tokenMode    = 0o600
)

type enrolRequest struct {
	Token    string `json:"token"`
	Hostname string `json:"hostname"`
	OS       string `json:"os"`
	Version  string `json:"version"`
	// the request for a client certificate; left out when this server runs token-only
	CSR string `json:"csr,omitempty"`
	// this machine stays out of the tunnel (CMD_AGENT_VPN=0): the hub then gives no place in it, and names an
	// address of the listener that can be reached from outside it
	NoVPN bool `json:"noVpn,omitempty"`
}

type enrolReply struct {
	AgentToken string `json:"agentToken"`
	Hostname   string `json:"hostname"`
	Site       string `json:"site"`
	Error      string `json:"error"`
	// Взаимный TLS: what the hub signed for this server, its own CA, and where certificate-carrying
	// calls go. All three empty — the hub has no CA and the agent stays on its token.
	MTLS       bool   `json:"mtls"`
	ClientCert string `json:"clientCert"`
	CaCert     string `json:"caCert"`
	AgentURL   string `json:"agentUrl"`
	NotAfter   string `json:"certNotAfter"`
	// a place in the hub's private link, when it has one (vpn.go). Absent on a hub without a tunnel,
	// which is the ordinary case and changes nothing else about enrolling.
	VPN *vpnGrant `json:"vpn"`
}

// refusedError is the hub saying no (4xx): the snapshot is wrong or this agent is not welcome any more.
// Spooling it would fill the disk with something that can never be accepted, so it is dropped instead —
// unlike a hub that simply did not answer, which is what the spool is for.
type refusedError struct{ msg string }

func (e *refusedError) Error() string { return e.msg }

type snapshotReply struct {
	OK     bool   `json:"ok"`
	Error  string `json:"error"`
	Config struct {
		SnapshotIntervalSec int `json:"snapshotIntervalSec"`
	} `json:"config"`
}

// enrol exchanges a one-time token for this server's own and writes it to the token file, mode 600.
// It is the only call that carries somebody else's secret, and it happens once per server.
func enrol(cfg *Config, enrolToken string) error {
	if err := cfg.requireHub(); err != nil {
		return err
	}
	snap, err := collect(cfg)
	if err != nil {
		return err
	}
	// the key is made here and now; only the request to sign it travels
	var csrPEM, keyPEM []byte
	if cfg.MTLS {
		csrPEM, keyPEM, err = newKeyAndCSR(snap.Host.Hostname)
		if err != nil {
			return fmt.Errorf("the key for this server could not be made: %w", err)
		}
	}
	body, err := json.Marshal(enrolRequest{
		Token: enrolToken, Hostname: snap.Host.Hostname, OS: snap.Host.OS, Version: version,
		CSR: string(csrPEM), NoVPN: !cfg.VPN,
	})
	if err != nil {
		return err
	}
	status, reply, err := post(cfg, "/api/agent/enrol", "", body)
	if err != nil {
		return err
	}
	var parsed enrolReply
	_ = json.Unmarshal(reply, &parsed)
	if status/100 != 2 || parsed.AgentToken == "" {
		return fmt.Errorf("the hub refused the enrolment (HTTP %d%s)", status, reason(parsed.Error))
	}
	if err := writeToken(cfg.TokenFile, parsed.AgentToken); err != nil {
		return err
	}
	if err := rememberHub(cfg); err != nil {
		fmt.Printf("note: the hub address could not be written to %s (%v) — set CMD_HUB_URL in %s\n",
			cfg.HubFile, err, defaultConfigFile)
	}
	switch old, err := alignConfiguredHub(cfg.ConfigFile, cfg.HubURL); {
	case err != nil:
		fmt.Printf("note: %s still says CMD_HUB_URL=… and could not be changed (%v) — it decides where this\n"+
			"      server reports, so set it to %s by hand or the next run goes to the old hub\n",
			cfg.ConfigFile, err, cfg.HubURL)
	case old != "":
		fmt.Printf("%s pointed at %s — brought into line with %s\n", cfg.ConfigFile, old, cfg.HubURL)
	}
	site := parsed.Site
	if site == "" {
		site = "—"
	}
	fmt.Printf("enrolled as %s (site %s); the token is in %s\n", parsed.Hostname, site, cfg.TokenFile)

	// The certificate is a bonus, not a condition: the server is enrolled either way, and a hub with no CA
	// of its own simply leaves it on the token. What happened is said out loud, so neither state is a guess.
	switch {
	case !cfg.MTLS:
		fmt.Println("mutual TLS: off by request (CMD_AGENT_MTLS=0) — the token alone")
	case parsed.ClientCert == "":
		fmt.Println("mutual TLS: the hub issued no certificate — carrying on with the token alone")
	default:
		if err := saveIdentity(cfg, keyPEM, parsed.ClientCert, parsed.CaCert); err != nil {
			return err
		}
		if err := saveAgentURL(cfg, parsed.AgentURL); err != nil {
			return err
		}
		where := parsed.AgentURL
		if where == "" {
			where = "the hub has no agents' listener set (CMD_AGENT_URL) — calls stay on " + cfg.HubURL
		}
		fmt.Printf("mutual TLS: certificate in %s, good until %s; calls go to %s\n", cfg.CertFile, parsed.NotAfter, where)
	}

	// The private link, if the hub handed one out. Like the certificate, it is not a condition of being
	// enrolled: this server is in either way, and anything that goes wrong here is said out loud.
	if parsed.VPN == nil {
		fmt.Println("private link: the hub has none — calls go over the address above")
	} else if !cfg.VPN {
		fmt.Println("private link: turned off on this machine (CMD_AGENT_VPN=0) — calls go over the address above")
	} else if err := saveVPN(parsed.VPN); err != nil {
		fmt.Printf("private link: %v — calls go over the address above\n", err)
	}
	return nil
}

// sendOnce collects a snapshot and sends it, oldest spooled ones first. Anything that cannot be sent is
// spooled, so an unreachable hub costs nothing but disk.
func sendOnce(cfg *Config) error {
	if err := cfg.requireHub(); err != nil {
		return err
	}
	token, err := readToken(cfg.TokenFile)
	if err != nil {
		return err
	}
	// before anything is sent: a certificate two thirds through its life is renewed now, while the current
	// one still works, rather than after it stops
	renewIfNeeded(cfg, token)
	snap, err := collect(cfg)
	if err != nil {
		return err
	}
	body, err := json.Marshal(snap)
	if err != nil {
		return err
	}

	// what is already waiting goes first, so the hub sees the changes in the order they happened
	flushSpool(cfg, token)
	flushEventSpool(cfg, token)

	// What changed since the hub was last told anything (events.go). Worked out before the send and sent
	// after it, in that order and only on success: the comparison is against the snapshot the hub really
	// has, so a failed send means the same changes are found again next time instead of being lost — and
	// never reported twice.
	events := diffSnapshots(lastSnapshot(cfg), snap)

	if err := send(cfg, token, body); err != nil {
		var refused *refusedError
		if errors.As(err, &refused) {
			return err
		}
		if spoolErr := spoolAdd(cfg.SpoolDir, body); spoolErr != nil {
			return fmt.Errorf("%v; and it could not be spooled either: %v", err, spoolErr)
		}
		return fmt.Errorf("%v — kept in %s, it will be sent when the hub answers again", err, cfg.SpoolDir)
	}
	saveLastSnapshot(cfg, body)
	if err := sendPlatform(cfg, token); err != nil {
		fmt.Fprintf(os.Stderr, "platform: %v\n", err)
	}
	if err := sendEvents(cfg, token, events); err != nil {
		// the snapshot is in; the events are the extra, so this is said and not returned as a failure
		fmt.Fprintf(os.Stderr, "events: %v\n", err)
	}
	return nil
}

// sendSnapshot sends one snapshot, spooling it when the hub cannot be reached — the same rule as a snapshot
// of this server itself: nothing is lost because the hub was down, and a refusal is not retried for ever.
func sendSnapshot(cfg *Config, token string, snap *Snapshot) error {
	body, err := json.Marshal(snap)
	if err != nil {
		return err
	}
	if err := send(cfg, token, body); err != nil {
		var refused *refusedError
		if errors.As(err, &refused) {
			return err
		}
		if spoolErr := spoolAdd(cfg.SpoolDir, body); spoolErr != nil {
			return fmt.Errorf("%v; and it could not be spooled either: %v", err, spoolErr)
		}
		return fmt.Errorf("%v — kept in %s, it will be sent when the hub answers again", err, cfg.SpoolDir)
	}
	return nil
}

// sendDevices reports what the collector saw that is not a machine. Unlike a snapshot it is not spooled: a
// device report is a picture of now, and an hour-old picture of a switch is worth less than the next one,
// which is a minute away.
func sendDevices(cfg *Config, token string, devices []ReportedDevice) error {
	body, err := json.Marshal(map[string]any{"devices": devices})
	if err != nil {
		return err
	}
	status, reply, err := post(cfg, "/api/agent/devices", token, body)
	if err != nil {
		return err
	}
	if status/100 != 2 {
		return fmt.Errorf("the hub refused the device report (%d): %s", status, reason(string(reply)))
	}
	return nil
}

func send(cfg *Config, token string, body []byte) error {
	status, reply, err := post(cfg, "/api/agent/snapshot", token, body)
	if err != nil {
		return err
	}
	var parsed snapshotReply
	_ = json.Unmarshal(reply, &parsed)
	if status == 401 {
		return &refusedError{fmt.Sprintf("the hub does not know this agent any more — enrol it again (HTTP 401%s)", reason(parsed.Error))}
	}
	if status/100 == 4 {
		return &refusedError{fmt.Sprintf("the hub refused the snapshot (HTTP %d%s)", status, reason(parsed.Error))}
	}
	if status/100 != 2 {
		return fmt.Errorf("the hub could not take the snapshot (HTTP %d%s)", status, reason(parsed.Error))
	}
	// the answer is the only channel from the hub, and it carries settings, never commands
	if secs := parsed.Config.SnapshotIntervalSec; secs > 0 {
		if next := time.Duration(secs) * time.Second; next >= minInterval {
			cfg.Interval = next
		}
	}
	return nil
}

func post(cfg *Config, path, token string, body []byte) (int, []byte, error) {
	base := postURL(cfg, path)
	req, err := http.NewRequest(http.MethodPost, base+path, bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "cmd-agent/"+version)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	client := &http.Client{Timeout: httpTimeout, Transport: transport(cfg, base)}
	res, err := client.Do(req)
	if err != nil {
		return 0, nil, fmt.Errorf("the hub did not answer: %w", err)
	}
	defer res.Body.Close()
	reply, _ := io.ReadAll(io.LimitReader(res.Body, maxReplyRead))
	return res.StatusCode, reply, nil
}

// postURL: a call that carries a certificate goes to the agents' own listener, because that is the only
// place the certificate is checked. Enrolment never can — there is no certificate yet — and a server with
// no identity, or a hub with no such listener, stays on the ordinary address.
func postURL(cfg *Config, path string) string {
	if path == "/api/agent/enrol" || identity(cfg) == nil {
		return cfg.HubURL
	}
	if u := agentURL(cfg); u != "" {
		return u
	}
	return cfg.HubURL
}

func writeToken(path, token string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	// O_CREATE leaves the mode and the owner of a file that already exists alone. That matters: when
	// metrics are set up, the installer makes this file group-readable so vmagent can send it as its
	// bearer token — and re-enrolling the server must not quietly take that away and stop the metrics.
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, tokenMode)
	if err != nil {
		return err
	}
	_, werr := f.WriteString(token + "\n")
	cerr := f.Close()
	if werr != nil {
		return werr
	}
	return cerr
}

func readToken(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return "", errors.New("this server is not enrolled yet — run: cmd-agent enrol --hub URL --token cmd-enrol-…")
		}
		return "", err
	}
	token := strings.TrimSpace(string(b))
	if token == "" {
		return "", fmt.Errorf("the token file %s is empty", path)
	}
	return token, nil
}

func reason(msg string) string {
	if msg == "" {
		return ""
	}
	return ": " + msg
}
