package main

import (
	"bytes"
	"crypto/md5"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"hash"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testConfig(t *testing.T) *Config {
	t.Helper()
	return &Config{TokenFile: filepath.Join(t.TempDir(), "token"), Sources: true}
}

// RFC 3414 A.3: the keys the standard itself works out for "maplesyrup".
func TestLocalKeyMatchesTheStandard(t *testing.T) {
	engine, _ := hex.DecodeString("000000000000000000000002")
	hashes := map[string]func() hash.Hash{"md5": md5.New, "sha": sha1.New}
	for name, want := range map[string]string{
		"md5": "526f5eed9fcce26f8964c2930787d82b",
		"sha": "6695febc9288e36282235fc7151f128497b38f3f",
	} {
		if got := hex.EncodeToString(localKey(hashes[name], "maplesyrup", engine)); got != want {
			t.Errorf("%s: %s, want %s", name, got, want)
		}
	}
}

func TestReadBERTakesLongLengths(t *testing.T) {
	v, rest, err := readBER([]byte{0x04, 0x82, 0x00, 0x02, 'h', 'i', 0xff})
	if err != nil || string(v.body) != "hi" || len(rest) != 1 {
		t.Fatalf("%v %q %v", v, rest, err)
	}
	for _, bad := range [][]byte{{}, {4}, {4, 5, 1}, {4, 0x80}, {4, 0x84, 0xff, 0xff, 0xff, 0xff}} {
		if _, _, err := readBER(bad); err == nil {
			t.Errorf("% x was accepted", bad)
		}
	}
}

func TestOidRoundTrip(t *testing.T) {
	want := []int{1, 3, 6, 1, 4, 1, 11, 2, 300, 70000, 0}
	v, _, err := readBER(berOid(want))
	if err != nil {
		t.Fatal(err)
	}
	if got := readOid(v.body); oidString(got) != oidString(want) {
		t.Fatalf("%v", got)
	}
}

func TestSourceAddressStaysOutsideThisMachine(t *testing.T) {
	for _, bad := range []string{"", "127.0.0.1", "127.0.0.1:8006", "[::1]:8006", "169.254.169.254", "0.0.0.0", "a/b", "u@h"} {
		if checkSourceAddress(bad) == nil {
			t.Errorf("%q was accepted", bad)
		}
	}
	for _, ok := range []string{"192.168.50.8", "192.168.50.8:8006", "10.0.0.2"} {
		if err := checkSourceAddress(ok); err != nil {
			t.Errorf("%q: %v", ok, err)
		}
	}
}

func TestGuestConfigKeepsNoSecrets(t *testing.T) {
	raw := json.RawMessage(`{"cores":2,"net0":"name=eth0,hwaddr=BC:24:11:AA:BB:CC,ip=dhcp","cipassword":"x","sshkeys":"k","env":"A=b"}`)
	out, ours := guestConfig(raw, map[string]bool{"bc:24:11:aa:bb:cc": true})
	if !ours {
		t.Error("its own container was not recognised")
	}
	for _, s := range []string{"cipassword", "sshkeys", "env"} {
		if bytes.Contains(out, []byte(s)) {
			t.Errorf("%s got through: %s", s, out)
		}
	}
	if _, ours := guestConfig(raw, map[string]bool{"bc:24:11:00:00:00": true}); ours {
		t.Error("somebody else's container was taken for its own")
	}
}

// fakePve answers like a Proxmox with one node.
func fakePve(t *testing.T, password string, forbidden string) *httptest.Server {
	t.Helper()
	return httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/api2/json")
		if path == "/access/ticket" {
			_ = r.ParseForm()
			if r.Form.Get("username") != "root@pam" || r.Form.Get("password") != password {
				w.WriteHeader(401)
				return
			}
			_, _ = w.Write([]byte(`{"data":{"ticket":"PVE:root@pam:1+/=="}}`))
			return
		}
		if r.Method != http.MethodGet {
			t.Errorf("%s %s: a source is only read", r.Method, path)
		}
		c, err := r.Cookie("PVEAuthCookie")
		if err != nil || c.Value != "PVE%3Aroot%40pam%3A1%2B%2F%3D%3D" {
			w.WriteHeader(401)
			return
		}
		if forbidden != "" && strings.HasPrefix(path, forbidden) {
			w.WriteHeader(403)
			return
		}
		answers := map[string]string{
			"/nodes":                 `[{"node":"pve1"}]`,
			"/nodes/pve1/lxc":        `[{"vmid":101,"status":"running"}]`,
			"/nodes/pve1/qemu":       `[]`,
			"/nodes/pve1/disks/list": `[{"devpath":"/dev/sda"}]`,
			"/nodes/pve1/disks/zfs":  `[{"name":"tank"}]`,
		}
		a, ok := answers[path]
		if !ok {
			a = `{}`
		}
		_, _ = w.Write([]byte(`{"data":` + a + `}`))
	}))
}

func pveFor(t *testing.T, cfg *Config, srv *httptest.Server, password string) *pveReader {
	t.Helper()
	return newPveReader(cfg, Source{ID: "s1", Kind: "proxmox", Address: strings.TrimPrefix(srv.URL, "https://"), Username: "root", Rev: 1},
		&sourceSecret{Password: password})
}

func TestProxmoxIsReadAndAskedAgainOnlyWhenDue(t *testing.T) {
	srv := fakePve(t, "right", "")
	defer srv.Close()
	r := pveFor(t, testConfig(t), srv, "right")
	now := time.Now()
	first := r.read(now)
	if first.Status != "ok" || first.Node != "pve1" || first.Fingerprint == "" {
		t.Fatalf("%+v", first)
	}
	for _, p := range []string{"/nodes/pve1/status", "/nodes/pve1/lxc/101/config", "/nodes/pve1/disks/zfs/tank", "/nodes/pve1/disks/smart?disk=%2Fdev%2Fsda"} {
		if first.Readings[p] == nil {
			t.Errorf("%s was not read", p)
		}
	}
	second := r.read(now.Add(30 * time.Second))
	if second.Readings["/nodes/pve1/status"] == nil || second.Readings["/nodes/pve1/disks/smart?disk=%2Fdev%2Fsda"] != nil {
		t.Errorf("the second round: %d readings", len(second.Readings))
	}
}

func TestProxmoxSaysWhatIsWrong(t *testing.T) {
	srv := fakePve(t, "right", "/nodes/pve1/disks")
	cfg := testConfig(t)
	if got := pveFor(t, cfg, srv, "wrong").read(time.Now()); got.Status != "wrong-login" {
		t.Errorf("wrong password: %+v", got)
	}
	got := pveFor(t, cfg, srv, "right").read(time.Now())
	if got.Status != "limited" || !strings.Contains(got.Detail, "/nodes/pve1/disks/list") {
		t.Errorf("no rights to the disks: %s %s", got.Status, got.Detail)
	}
	srv.Close()
	if got := pveFor(t, cfg, srv, "right").read(time.Now()); got.Status != "no-answer" {
		t.Errorf("nobody there: %+v", got)
	}
}

func TestAnotherCertificateGetsNoPassword(t *testing.T) {
	srv := fakePve(t, "right", "")
	defer srv.Close()
	cfg := testConfig(t)
	r := pveFor(t, cfg, srv, "right")
	if err := writePin(cfg, r.src, "00:11"); err != nil {
		t.Fatal(err)
	}
	if got := r.read(time.Now()); got.Status != "cert-changed" {
		t.Fatalf("%+v", got)
	}
	// saved again by a person: the new certificate is the one they mean
	r.src.Rev = 2
	if got := r.read(time.Now()); got.Status != "ok" {
		t.Fatalf("%+v", got)
	}
}

func TestSourceKeyIsMadeOnceAndKeptPrivate(t *testing.T) {
	cfg := testConfig(t)
	a, err := sourceKey(cfg)
	if err != nil {
		t.Fatal(err)
	}
	b, err := sourceKey(cfg)
	if err != nil || !a.Equal(b) {
		t.Fatal("the key changed between two starts", err)
	}
	info, err := os.Stat(filepath.Join(stateDir(cfg), "sources.key"))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("%v %v", info.Mode(), err)
	}
}

func TestMergeKeepsWhatTheHubHasNotTaken(t *testing.T) {
	old := &SourceResult{Rev: 1, Readings: map[string]json.RawMessage{"a": []byte("1"), "b": []byte("1")}}
	got := mergeResults(old, &SourceResult{Rev: 1, Status: "ok", Readings: map[string]json.RawMessage{"b": []byte("2")}})
	if string(got.Readings["a"]) != "1" || string(got.Readings["b"]) != "2" || got.Status != "ok" {
		t.Fatalf("%+v", got)
	}
	if got := mergeResults(old, &SourceResult{Rev: 2}); len(got.Readings) != 0 {
		t.Fatal("readings of another login were kept")
	}
}

func TestHPSwitchesSayTheirModel(t *testing.T) {
	for descr, want := range map[string][2]string{
		"ProCurve J4900B Switch 2626, revision H.10.119, ROM H.08.05 (/sw/code/build/fish)":         {"ProCurve", "Switch 2626 (J4900B)"},
		"HP J4900B ProCurve Switch 2626, revision H.10.83, ROM H.08.02 (/sw/code/build/fish(mkfs))": {"ProCurve", "Switch 2626 (J4900B)"},
		"HP J9773A 2530-24G-PoEP Switch, revision YA.16.02.0012, ROM YA.15.20":                      {"HP", "2530-24G-PoEP Switch (J9773A)"},
		"Aruba JL253A 2930F-24G-4SFP+ Switch, revision WC.16.10":                                    {"Aruba", "2930F-24G-4SFP+ Switch (JL253A)"},
		"Cisco IOS Software, C2960 Software":                                                        {"Cisco", ""},
	} {
		if v, m := snmpVendorOf(descr), modelFromDescr(descr); v != want[0] || m != want[1] {
			t.Errorf("%s: %q %q", descr, v, m)
		}
	}
}

func TestCmdMetricsKeepsOnlyCMDSamples(t *testing.T) {
	page := "# HELP node_load1 x\nnode_load1 0.3\n# TYPE cmd_flow_bytes_total counter\ncmd_flow_bytes_total{src=\"10.0.0.2\",dst=\"10.0.0.1\",dport=\"53\",proto=\"udp\",dir=\"out\"} 42\n  cmd_flow_exporter_up 1\n"
	text, n, err := cmdMetrics(strings.NewReader(page))
	if err != nil || n != 2 {
		t.Fatalf("got %d lines, %v", n, err)
	}
	if strings.Contains(text, "node_load1") || strings.Contains(text, "#") {
		t.Fatalf("foreign metric or comment kept: %q", text)
	}
}

func TestExporterReaderStatuses(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/metrics" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte("node_load1 1\ncmd_flow_flows 3\n"))
	}))
	defer srv.Close()
	r := newExporterReader(Source{Address: strings.TrimPrefix(srv.URL, "http://")})
	if res := r.read(time.Now()); res.Status != "ok" || !strings.Contains(string(res.Readings["metrics"]), "cmd_flow_flows 3") {
		t.Fatalf("got %+v", res)
	}
	bad := newExporterReader(Source{Address: "127.0.0.1:1"})
	if res := bad.read(time.Now()); res.Status != "no-answer" {
		t.Fatalf("got %+v", res)
	}
}

func TestSourcesAreReadEveryFiveSecondsButNotHammered(t *testing.T) {
	at := time.Now()
	for _, c := range []struct {
		took   time.Duration
		status string
		want   time.Duration
	}{
		{time.Second, "ok", 5 * time.Second},
		{4 * time.Second, "limited", 12 * time.Second},
		{time.Second, "no-answer", 11 * time.Second},
		{time.Second, "wrong-login", 31 * time.Second},
	} {
		if got := (&sourceSlot{}).after(at, at.Add(c.took), c.status).Sub(at); got != c.want {
			t.Errorf("%v %s: again after %v, want %v", c.took, c.status, got, c.want)
		}
	}
	slots := map[string]*sourceSlot{"a": {next: at.Add(2 * time.Second)}, "b": {busy: true}}
	if got := nextWake(slots, at); got != 2*time.Second {
		t.Errorf("woken after %v", got)
	}
}

func TestDisksTakeTurnsAfterTheFirstRound(t *testing.T) {
	srv := fakePve(t, "right", "")
	defer srv.Close()
	r := pveFor(t, testConfig(t), srv, "right")
	now := time.Now()
	r.read(now)
	r.disks = []string{"/dev/sda", "/dev/sdb", "/dev/sdc", "/dev/sdd"}
	seen := map[string]bool{}
	for i := 1; i <= 2; i++ {
		n := 0
		for p := range r.read(now.Add(everyTwo + time.Duration(i)*time.Second)).Readings {
			if strings.Contains(p, "/disks/smart") {
				n++
				seen[p] = true
			}
		}
		if n != pveSmartAtOnce {
			t.Errorf("round %d asked %d disks", i, n)
		}
	}
	if len(seen) != 4 {
		t.Errorf("disks asked: %v", seen)
	}
}

// The whole loop against a hub: an answer is sent when it is there, not at the next tick.
func TestAnswersReachTheHubAtOnce(t *testing.T) {
	var calls int
	var took time.Duration
	start := time.Now()
	hub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Results []SourceResult `json:"results"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		calls++
		if len(body.Results) > 0 {
			took = time.Since(start)
			w.WriteHeader(http.StatusForbidden) // enough: the loop ends
			_, _ = w.Write([]byte(`{"error":"not a collector"}`))
			return
		}
		// an address the agent refuses is answered without a network
		_, _ = w.Write([]byte(`{"sources":[{"id":"s1","kind":"proxmox","address":"127.0.0.1","username":"u","secret":"","rev":1}]}`))
	}))
	defer hub.Close()
	cfg := testConfig(t)
	cfg.HubURL = hub.URL
	if err := os.WriteFile(cfg.TokenFile, []byte("cmda_test\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := sourcesLoop(cfg); err != errNotCollector {
		t.Fatal(err)
	}
	if calls != 2 || took > 3*time.Second {
		t.Errorf("%d calls, the answer came after %v", calls, took)
	}
}
