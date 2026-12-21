package main

// Sources: what stands at this site and is read over the network with a login an administrator typed into CMD —
// a Proxmox host, a switch, a server's management controller. Only a collector does this, and all it does is read.
//
// The login never travels or rests in the open. This collector makes a key pair of its own and tells the hub the
// public half; the hub seals the password to it the moment it is typed, keeps only the sealed form, and cannot
// open it again. The address and the user name are bound into the seal, so nobody who can edit the hub's database
// can send a stored password somewhere else.
//
// What a source may be asked is fixed in this program (sources_proxmox.go, sources_snmp.go, sources_bmc.go). The hub names an
// address and a kind; it cannot name a question, and there is no code here that changes anything on the other end.
// CMD_AGENT_SOURCES=off keeps a collector out of this altogether.

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	sourcesPath    = "/api/agent/sources"
	sourcesTick    = 15 * time.Second // how often the hub is asked what to read — and so how soon a new source answers
	sourceInterval = 30 * time.Second // how often each source is read
	sourceAtOnce   = 4                // sources read at the same time
	sourceDeadline = 90 * time.Second
	sourceKeyInfo  = "cmd-source-v1"
)

// Source is one line of the hub's answer.
type Source struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"` // proxmox / snmp / bmc / exporter
	Address  string `json:"address"`
	Username string `json:"username"`
	Secret   string `json:"secret"`
	// grows each time a person saves the source: what was remembered about it (a pinned certificate) starts over
	Rev int `json:"rev"`
}

// sourceSecret is what the seal holds.
type sourceSecret struct {
	Password string `json:"password"`
	// SNMPv3 only: a separate pass phrase for encryption; empty means the password serves for both
	PrivPassword string `json:"privPassword"`
	AuthProtocol string `json:"authProtocol"` // sha / sha256 / md5
}

// SourceResult is what is said back about one source. Readings are kept as the box gave them: what they mean is
// the hub's business, so a new figure on a page does not need a new agent.
type SourceResult struct {
	ID  string `json:"id"`
	Rev int    `json:"rev"`
	// ok / limited / wrong-login / no-answer / no-rights / needs-token / cert-changed / needs-secret / error
	Status      string                     `json:"status"`
	Detail      string                     `json:"detail,omitempty"`
	Fingerprint string                     `json:"fingerprint,omitempty"`
	Node        string                     `json:"node,omitempty"`
	Readings    map[string]json.RawMessage `json:"readings,omitempty"`
	// the chassis, when this collector runs in a container of the very host it is reading
	System *SystemInfo `json:"system,omitempty"`
	// …and the boxes its disks stand in
	Enclosures []Enclosure `json:"enclosures,omitempty"`
	// …and its expansion slots
	Slots  []Slot        `json:"slots,omitempty"`
	Switch *SwitchReport `json:"switch,omitempty"`
	BMC    *BMCReport    `json:"bmc,omitempty"`
}

// sourceError carries the status a person will read.
type sourceError struct{ status, detail string }

func (e *sourceError) Error() string { return e.status + ": " + e.detail }

type sourceReader interface {
	read(now time.Time) *SourceResult
}

type sourceSlot struct {
	src    Source
	reader sourceReader
	next   time.Time
	busy   bool
}

type sourcesReply struct {
	Sources []Source `json:"sources"`
	Error   string   `json:"error"`
}

var errNotCollector = errors.New("this agent is not a collector — sources are read by the collector of a site")

// sourcesLoop asks the hub what to read, reads it, and says what came of it, until stopped. A hub that does not
// answer changes nothing: the sources already known go on being read, and the newest answer of each waits.
func sourcesLoop(cfg *Config) error {
	if !cfg.Sources {
		fmt.Println("reading sources is off on this machine (CMD_AGENT_SOURCES=off)")
		return nil
	}
	if err := cfg.requireHub(); err != nil {
		return err
	}
	key, err := sourceKey(cfg)
	if err != nil {
		return err
	}
	slots := map[string]*sourceSlot{}
	waiting := map[string]*SourceResult{}
	var mu sync.Mutex
	gate := make(chan struct{}, sourceAtOnce)
	said := ""

	for {
		// read again every time: a re-enrolled agent has a new one
		token, err := readToken(cfg.TokenFile)
		if err != nil {
			return err
		}
		renewIfNeeded(cfg, token)

		mu.Lock()
		out := make([]*SourceResult, 0, len(waiting))
		for _, r := range waiting {
			out = append(out, r)
		}
		mu.Unlock()

		sources, err := exchangeSources(cfg, token, key, out)
		switch {
		case errors.Is(err, errNotCollector):
			return err
		case err != nil:
			// once per reason, not every fifteen seconds
			if err.Error() != said {
				said = err.Error()
				fmt.Fprintf(os.Stderr, "cmd-agent: %v\n", err)
			}
		default:
			said = ""
			mu.Lock()
			for _, r := range out {
				if waiting[r.ID] == r {
					delete(waiting, r.ID)
				}
			}
			known := map[string]bool{}
			for _, s := range sources {
				known[s.ID] = true
				if cur := slots[s.ID]; cur != nil && cur.src == s {
					continue
				}
				slots[s.ID] = &sourceSlot{src: s, reader: newSourceReader(cfg, key, s)}
			}
			for id := range slots {
				if !known[id] {
					delete(slots, id)
					delete(waiting, id)
					_ = os.Remove(pinPath(cfg, id))
				}
			}
			mu.Unlock()
		}

		mu.Lock()
		now := time.Now()
		for id, sl := range slots {
			if sl.busy || now.Before(sl.next) {
				continue
			}
			sl.busy = true
			sl.next = now.Add(sourceInterval)
			go func(id string, sl *sourceSlot) {
				gate <- struct{}{}
				res := sl.reader.read(time.Now())
				<-gate
				res.ID, res.Rev = sl.src.ID, sl.src.Rev
				mu.Lock()
				defer mu.Unlock()
				sl.busy = false
				// removed or changed while it was being read: what came back belongs to nobody
				if slots[id] != sl {
					return
				}
				waiting[id] = mergeResults(waiting[id], res)
			}(id, sl)
		}
		mu.Unlock()
		time.Sleep(sourcesTick)
	}
}

// mergeResults keeps the slow readings of an answer the hub has not taken yet: they are not asked again for a while.
func mergeResults(old, cur *SourceResult) *SourceResult {
	if old == nil || old.Rev != cur.Rev || len(old.Readings) == 0 {
		return cur
	}
	merged := *cur
	merged.Readings = map[string]json.RawMessage{}
	for k, v := range old.Readings {
		merged.Readings[k] = v
	}
	for k, v := range cur.Readings {
		merged.Readings[k] = v
	}
	return &merged
}

// failedReader is a source that cannot even be asked: its secret does not open, or its address is not acceptable.
type failedReader struct{ err *sourceError }

func (f failedReader) read(time.Time) *SourceResult {
	return &SourceResult{Status: f.err.status, Detail: f.err.detail}
}

func newSourceReader(cfg *Config, key *ecdh.PrivateKey, s Source) sourceReader {
	if err := checkSourceAddress(s.Address); err != nil {
		return failedReader{&sourceError{"error", err.Error()}}
	}
	// an exporter has no login: nothing is sealed for it
	if s.Kind == "exporter" {
		return newExporterReader(s)
	}
	secret, err := openSourceSecret(key, s)
	if err != nil {
		return failedReader{&sourceError{"needs-secret", err.Error()}}
	}
	switch s.Kind {
	case "proxmox":
		return newPveReader(cfg, s, secret)
	case "snmp":
		return newSwitchReader(s, secret)
	case "bmc":
		return newBMCReader(cfg, s, secret)
	}
	return failedReader{&sourceError{"error", "this agent does not know how to read a source of kind " + s.Kind + " — update it (cmd-agent-update)"}}
}

// checkSourceAddress keeps a source outside this machine: its own services and the link-local range (a cloud's
// metadata service lives there) are nobody's to read through a collector.
func checkSourceAddress(address string) error {
	host := address
	if h, _, err := net.SplitHostPort(address); err == nil {
		host = h
	}
	if host == "" || strings.ContainsAny(host, "/@ ") {
		return fmt.Errorf("%q is not an address", address)
	}
	ips := []net.IP{net.ParseIP(host)}
	if ips[0] == nil {
		// a name that does not resolve yet fails later, as "no answer"
		ips, _ = net.LookupIP(host)
	}
	for _, ip := range ips {
		if ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.IsMulticast() {
			return fmt.Errorf("%s points at this machine or at no machine at all", address)
		}
	}
	return nil
}

func exchangeSources(cfg *Config, token string, key *ecdh.PrivateKey, results []*SourceResult) ([]Source, error) {
	body, err := json.Marshal(map[string]any{
		"publicKey": base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes()),
		"results":   results,
	})
	if err != nil {
		return nil, err
	}
	status, reply, err := post(cfg, sourcesPath, token, body)
	if err != nil {
		return nil, err
	}
	var parsed sourcesReply
	_ = json.Unmarshal(reply, &parsed)
	switch {
	case status == http.StatusForbidden && parsed.Error == "not a collector":
		return nil, errNotCollector
	case status == http.StatusNotFound:
		return nil, errors.New("the hub does not know sources yet — update CMD")
	case status/100 != 2:
		return nil, fmt.Errorf("the hub did not hand out sources (HTTP %d%s)", status, reason(parsed.Error))
	}
	return parsed.Sources, nil
}

// checkCollector answers the installer: is there anything for the sources service to do on this machine.
func checkCollector(cfg *Config) error {
	if !cfg.Sources {
		return errors.New("off on this machine (CMD_AGENT_SOURCES=off)")
	}
	if err := cfg.requireHub(); err != nil {
		return err
	}
	token, err := readToken(cfg.TokenFile)
	if err != nil {
		return err
	}
	key, err := sourceKey(cfg)
	if err != nil {
		return err
	}
	_, err = exchangeSources(cfg, token, key, nil)
	return err
}

// ── the key and the seal ──

func stateDir(cfg *Config) string { return filepath.Dir(cfg.TokenFile) }

// sourceKey reads this collector's key, making it the first time. The private half never leaves the machine.
func sourceKey(cfg *Config) (*ecdh.PrivateKey, error) {
	path := filepath.Join(stateDir(cfg), "sources.key")
	if raw, err := os.ReadFile(path); err == nil {
		b, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(string(raw)))
		if err != nil {
			return nil, fmt.Errorf("%s is damaged — remove it and enter the passwords of the sources again", path)
		}
		return ecdh.X25519().NewPrivateKey(b)
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	key, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	// O_EXCL: the installer's check and the service may both be here for the first time, and one key must win
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		if os.IsExist(err) {
			time.Sleep(200 * time.Millisecond)
			return sourceKey(cfg)
		}
		return nil, err
	}
	_, werr := f.WriteString(base64.RawURLEncoding.EncodeToString(key.Bytes()) + "\n")
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	return key, werr
}

func sourceKeyID(pub []byte) string {
	s := sha256.Sum256(pub)
	return hex.EncodeToString(s[:8])
}

// sourceBinding is what the seal is tied to, the same text on both sides (app/src/lib/sourceSeal.ts).
func sourceBinding(s Source) []byte {
	return []byte(strings.Join([]string{s.ID, s.Kind, s.Address, s.Username}, "\n"))
}

// openSourceSecret opens x1.<key id>.<ephemeral public key>.<iv>.<ciphertext and tag>: X25519, HKDF-SHA256,
// AES-256-GCM.
func openSourceSecret(key *ecdh.PrivateKey, s Source) (*sourceSecret, error) {
	parts := strings.Split(s.Secret, ".")
	if len(parts) != 5 || parts[0] != "x1" {
		return nil, errors.New("no password is stored for this collector")
	}
	own := key.PublicKey().Bytes()
	if parts[1] != sourceKeyID(own) {
		return nil, errors.New("the password was stored for another collector")
	}
	raw := make([][]byte, 3)
	for i, p := range parts[2:] {
		b, err := base64.RawURLEncoding.DecodeString(p)
		if err != nil {
			return nil, errors.New("the stored password is damaged")
		}
		raw[i] = b
	}
	peer, err := ecdh.X25519().NewPublicKey(raw[0])
	if err != nil || len(raw[1]) != 12 {
		return nil, errors.New("the stored password is damaged")
	}
	shared, err := key.ECDH(peer)
	if err != nil {
		return nil, errors.New("the stored password is damaged")
	}
	// HKDF with one block of output, which is all a 256-bit key needs
	prk := hmac256(append(append([]byte{}, raw[0]...), own...), shared)
	block, err := aes.NewCipher(hmac256(prk, append([]byte(sourceKeyInfo), 1)))
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	plain, err := gcm.Open(nil, raw[1], raw[2], sourceBinding(s))
	if err != nil {
		return nil, errors.New("the password does not belong to this address and user — enter it again")
	}
	var out sourceSecret
	if err := json.Unmarshal(plain, &out); err != nil {
		return nil, errors.New("the stored password is damaged")
	}
	return &out, nil
}

func hmac256(key, msg []byte) []byte {
	m := hmac.New(sha256.New, key)
	m.Write(msg)
	return m.Sum(nil)
}

// ── the certificate a source showed the first time ──

type sourcePin struct {
	Rev         int    `json:"rev"`
	Fingerprint string `json:"fingerprint"`
}

func pinPath(cfg *Config, id string) string {
	safe := strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, id)
	return filepath.Join(stateDir(cfg), "source-"+safe+".pin")
}

func readPin(cfg *Config, s Source) string {
	raw, err := os.ReadFile(pinPath(cfg, s.ID))
	if err != nil {
		return ""
	}
	var p sourcePin
	if json.Unmarshal(raw, &p) != nil || p.Rev != s.Rev {
		return "" // saved again by a person since: whatever it shows now is what they mean
	}
	return p.Fingerprint
}

func writePin(cfg *Config, s Source, fingerprint string) error {
	raw, err := json.Marshal(sourcePin{Rev: s.Rev, Fingerprint: fingerprint})
	if err != nil {
		return err
	}
	return os.WriteFile(pinPath(cfg, s.ID), raw, 0o600)
}

// certPin holds a source to the certificate it showed the first time. Such boxes sign their own, so there is no
// authority to ask; verify runs on every handshake, before a single byte of the login is sent.
type certPin struct {
	cfg     *Config
	src     Source
	seen    string // the certificate this connection showed
	changed bool   // …and it is not the one it showed the first time
}

func (p *certPin) verify(state tls.ConnectionState) error {
	if len(state.PeerCertificates) == 0 {
		return errors.New("no certificate")
	}
	sum := sha256.Sum256(state.PeerCertificates[0].Raw)
	p.seen = colons(sum[:])
	pin := readPin(p.cfg, p.src)
	if pin == "" {
		p.changed = false
		return writePin(p.cfg, p.src, p.seen)
	}
	if p.changed = pin != p.seen; p.changed {
		return errors.New("the certificate is not the one seen before")
	}
	return nil
}

func (p *certPin) problem() error {
	return &sourceError{"cert-changed", "it now shows the certificate " + p.seen}
}
