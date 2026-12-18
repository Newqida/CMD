package main

// The agent's own key and the certificate the hub signs for it (platform/protocols.md, «Взаимный TLS»).
//
// Three rules shape this file:
//   1. the private key is made here and never leaves this machine — the hub only ever sees a CSR;
//   2. the certificate is a second factor, not a replacement: every call still carries the token;
//   3. a hub without a CA, or a network whose proxy opens TLS, keeps working on the token alone —
//      CMD_AGENT_MTLS=0 — because half the corporate networks in the world are that network.

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	// the key is read by vmagent too (same group as the token), the certificate is public by nature
	keyMode  = 0o640
	certMode = 0o644
	// renew when less than this much of the life is left: the hub signs for 90 days, so this is 2/3 through
	renewWhenLeft = 30 * 24 * time.Hour
)

type certReply struct {
	ClientCert string `json:"clientCert"`
	CaCert     string `json:"caCert"`
	NotAfter   string `json:"certNotAfter"`
	AgentURL   string `json:"agentUrl"`
	MTLS       bool   `json:"mtls"`
	Error      string `json:"error"`
}

// newKeyAndCSR makes this server's key pair and the request the hub signs. P-256 rather than RSA: smaller,
// faster on a weak machine, and supported by every TLS stack the hub sits behind.
func newKeyAndCSR(hostname string) (csrPEM []byte, keyPEM []byte, err error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	// The subject is a courtesy: the hub overwrites it with the agent id it gave out, because what a
	// server calls itself is not what the hub trusts.
	tmpl := &x509.CertificateRequest{
		Subject:            pkix.Name{CommonName: hostname},
		DNSNames:           []string{hostname},
		SignatureAlgorithm: x509.ECDSAWithSHA256,
	}
	der, err := x509.CreateCertificateRequest(rand.Reader, tmpl, key)
	if err != nil {
		return nil, nil, err
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return nil, nil, err
	}
	csrPEM = pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE REQUEST", Bytes: der})
	keyPEM = pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})
	return csrPEM, keyPEM, nil
}

// saveIdentity writes the key, the certificate and the hub's CA. The key is written first and the
// certificate last: a half-written identity must never look complete to the next run.
func saveIdentity(cfg *Config, keyPEM []byte, certPEM, caPEM string) error {
	if err := os.MkdirAll(filepath.Dir(cfg.CertFile), 0o750); err != nil {
		return err
	}
	if keyPEM != nil {
		if err := writeFileKeepMode(cfg.KeyFile, keyPEM, keyMode); err != nil {
			return fmt.Errorf("the private key could not be saved: %w", err)
		}
	}
	if caPEM != "" {
		if err := writeFileKeepMode(cfg.CaFile, []byte(caPEM), certMode); err != nil {
			return fmt.Errorf("the hub CA could not be saved: %w", err)
		}
	}
	if err := writeFileKeepMode(cfg.CertFile, []byte(certPEM), certMode); err != nil {
		return fmt.Errorf("the certificate could not be saved: %w", err)
	}
	return nil
}

// writeFileKeepMode leaves the mode of a file that already exists alone — the installer may have widened
// it for vmagent, and renewing a certificate must not quietly stop the metrics.
func writeFileKeepMode(path string, data []byte, mode os.FileMode) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	_, werr := f.Write(data)
	cerr := f.Close()
	if werr != nil {
		return werr
	}
	return cerr
}

// identity is the certificate this agent holds, or nil when it has none (token-only).
func identity(cfg *Config) *tls.Certificate {
	if !cfg.MTLS {
		return nil
	}
	pair, err := tls.LoadX509KeyPair(cfg.CertFile, cfg.KeyFile)
	if err != nil {
		return nil
	}
	return &pair
}

// certNotAfter says when the held certificate dies; the zero time means there is none to speak of.
func certNotAfter(cfg *Config) time.Time {
	raw, err := os.ReadFile(cfg.CertFile)
	if err != nil {
		return time.Time{}
	}
	block, _ := pem.Decode(raw)
	if block == nil {
		return time.Time{}
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return time.Time{}
	}
	return cert.NotAfter
}

// hubCAPool is the hub's own CA and nothing else: these certificates mean nothing outside this pair.
func hubCAPool(cfg *Config) *x509.CertPool {
	pem, err := os.ReadFile(cfg.CaFile)
	if err != nil {
		return nil
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		return nil
	}
	return pool
}

// agentURL is where a certificate-carrying call goes: the agents' own listener. Empty — there is no such
// listener to use, and the agent stays on the ordinary address with its token.
func agentURL(cfg *Config) string {
	if cfg.AgentURL != "" {
		return strings.TrimRight(cfg.AgentURL, "/")
	}
	raw, err := os.ReadFile(cfg.AgentURLFile)
	if err != nil {
		return ""
	}
	return strings.TrimRight(strings.TrimSpace(string(raw)), "/")
}

func saveAgentURL(cfg *Config, url string) error {
	if url == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(cfg.AgentURLFile), 0o750); err != nil {
		return err
	}
	return writeFileKeepMode(cfg.AgentURLFile, []byte(url+"\n"), certMode)
}

// renewIfNeeded asks for a new certificate once two thirds of the life are gone, presenting the current
// one. A failure is not fatal: the certificate still works today, and the next run tries again. Letting it
// expire is the one thing that is not allowed to happen quietly, so that is what gets said out loud.
func renewIfNeeded(cfg *Config, token string) {
	if !cfg.MTLS || identity(cfg) == nil {
		return
	}
	notAfter := certNotAfter(cfg)
	if notAfter.IsZero() || time.Until(notAfter) > renewWhenLeft {
		return
	}
	csrPEM, keyPEM, err := newKeyAndCSR(hostnameOf(cfg))
	if err != nil {
		fmt.Fprintf(os.Stderr, "certificate renewal: %v\n", err)
		return
	}
	body, err := json.Marshal(map[string]string{"csr": string(csrPEM)})
	if err != nil {
		fmt.Fprintf(os.Stderr, "certificate renewal: %v\n", err)
		return
	}
	status, reply, err := post(cfg, "/api/agent/cert", token, body)
	if err != nil {
		fmt.Fprintf(os.Stderr, "certificate renewal: %v\n", err)
		return
	}
	var parsed certReply
	_ = json.Unmarshal(reply, &parsed)
	if status/100 != 2 || parsed.ClientCert == "" {
		fmt.Fprintf(os.Stderr, "certificate renewal refused (HTTP %d%s); the certificate in use dies %s\n",
			status, reason(parsed.Error), notAfter.Format(time.RFC3339))
		return
	}
	if err := saveIdentity(cfg, keyPEM, parsed.ClientCert, parsed.CaCert); err != nil {
		fmt.Fprintf(os.Stderr, "certificate renewal: %v\n", err)
		return
	}
	fmt.Printf("certificate renewed, good until %s\n", parsed.NotAfter)
}

// transport is the one place TLS is decided: the client certificate when there is one, the hub's CA as the
// only root when the hub gave us one, and plain TLS otherwise. base is where the call goes.
//
// The agents' own listener presents a certificate of the hub's CA, which this server already holds — so a
// call there is always checked, whatever CMD_AGENT_INSECURE says. That switch is for the ordinary address
// (a self-signed hub, enrolment before there is a CA to check against), never for the listener.
func transport(cfg *Config, base string) *http.Transport {
	conf := &tls.Config{MinVersion: tls.VersionTLS12}
	pool := hubCAPool(cfg)
	if pair := identity(cfg); pair != nil {
		conf.Certificates = []tls.Certificate{*pair}
		if pool != nil {
			conf.RootCAs = pool
		}
	}
	toListener := base != "" && base == agentURL(cfg) && base != cfg.HubURL
	if cfg.Insecure && !(toListener && pool != nil) {
		conf.InsecureSkipVerify = true
	}
	return &http.Transport{TLSClientConfig: conf}
}

func hostnameOf(cfg *Config) string {
	if cfg.Hostname != "" {
		return cfg.Hostname
	}
	h, err := os.Hostname()
	if err != nil {
		return "cmd-agent"
	}
	return h
}
