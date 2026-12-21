package main

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Where the settings, the spool and this server's own token live is platform business: paths_linux.go and
// paths_windows.go say it. Everything else about the settings is the same on both.
const (
	defaultInterval = time.Hour
	minInterval     = time.Minute
	// how often a collector with power asks whether anything is waiting for it, and the floor under that:
	// often enough that a person watching the page sees something happen, rare enough that a site of a
	// hundred machines does not turn into a hundred pollers a second
	defaultPowerInterval = 30 * time.Second
	minPowerInterval     = 5
)

// Config comes from the settings file, then the environment, then the flags — later wins.
// The same KEY=value shape every CMD host script uses.
type Config struct {
	HubURL    string
	Hostname  string
	Device    string
	Interval  time.Duration
	SpoolDir  string
	TokenFile string
	// Insecure is about the hub alone; BMCInsecure about the BMCs the collector reads (Redfish), which are
	// self-signed almost everywhere. One switch for both meant that a collector reading a BMC had to stop
	// checking the hub too — and its token went to whoever answered.
	Insecure    bool
	BMCInsecure bool

	// Взаимный TLS (platform/protocols.md): the key and certificate this server presents, the hub's own CA
	// that signed it, and the agents' listener such a call goes to. MTLS is on unless the network makes it
	// impossible — a proxy that opens TLS is a man in the middle by construction.
	MTLS         bool
	CertFile     string
	KeyFile      string
	CaFile       string
	AgentURL     string
	AgentURLFile string

	// The private link (vpn.go). On unless turned off: CMD_AGENT_VPN=0 keeps this server out of the hub's
	// tunnel even when the hub offers it a place — the machine CMD runs on, for one, has no use for a
	// tunnel to itself.
	VPN bool

	// Where the hub address is remembered when the settings file does not carry it. A packaged install
	// (apt, dnf, Ansible) has no settings file to write, and enrolling is the moment the agent learns
	// which hub it answers to — so that is where it gets written down, beside the token it belongs with.
	HubFile string

	// The settings file this configuration was read from (--config, or the default). Enrolling writes
	// back to it: a CMD_HUB_URL left there by an earlier install outranks everything the enrolment
	// learned, so it has to be brought into line rather than left to win quietly.
	ConfigFile string

	// What the next snapshot is compared against, so that a disk going away gets a moment of its own
	// (events.go). Empty value in the settings turns the comparison off — then no events are sent.
	LastSnapshotFile string

	// The collector: machines of this site that cannot report themselves. TargetsFile lists them;
	// CollectUser is the account that may read them, and its password lives in a file of its own so that
	// the settings stay readable while the password does not.
	TargetsFile         string
	CollectUser         string
	CollectPasswordFile string
	// the SNMP community a switch, a UPS or a PDU is read with, when its own line does not say one
	CollectCommunity string

	// Power (power.go). Off unless this machine's own administrator turned it on here: the hub granting the
	// right is only half of it, and an agent nobody opted in for stays report-only, which is the promise
	// the package makes about itself. PowerInterval is how often it asks whether anything is waiting —
	// seconds, not the snapshot hour, because a power action nobody picks up for an hour is useless.
	Power         bool
	PowerInterval time.Duration

	// Sources (sources.go): a collector reads what an administrator typed on the site's page in CMD. On unless turned
	// off here; an agent that is not a collector has nothing to read either way.
	Sources bool
}

func loadConfig(path string) (*Config, error) {
	cfg := &Config{
		Interval:            defaultInterval,
		SpoolDir:            defaultSpoolDir,
		TokenFile:           defaultTokenFile,
		TargetsFile:         defaultTargetsFile,
		CollectPasswordFile: defaultCollectPasswordFile,
		MTLS:                true,
		VPN:                 true,
		CertFile:            defaultCertFile,
		KeyFile:             defaultKeyFile,
		CaFile:              defaultCaFile,
		AgentURLFile:        defaultAgentURLFile,
		HubFile:             defaultHubFile,
		LastSnapshotFile:    defaultLastSnapshotFile,
		PowerInterval:       defaultPowerInterval,
		Sources:             true,
	}
	fromFile, err := readKeyValues(path)
	if err != nil {
		return nil, err
	}
	cfg.ConfigFile = path
	get := func(key string) string {
		if v := os.Getenv(key); v != "" {
			return v
		}
		return fromFile[key]
	}
	if v := get("CMD_AGENT_HUB_FILE"); v != "" {
		cfg.HubFile = v
	}
	cfg.HubURL = strings.TrimRight(get("CMD_HUB_URL"), "/")
	if cfg.HubURL == "" {
		cfg.HubURL = rememberedHub(cfg.HubFile)
	}
	cfg.Hostname = get("CMD_AGENT_HOSTNAME")
	cfg.Device = get("CMD_AGENT_DEVICE")
	if v := get("CMD_AGENT_SPOOL"); v != "" {
		cfg.SpoolDir = v
	}
	if v := get("CMD_AGENT_TOKEN_FILE"); v != "" {
		cfg.TokenFile = v
	}
	if v := get("CMD_AGENT_INTERVAL"); v != "" {
		secs, err := strconv.Atoi(v)
		if err != nil {
			return nil, fmt.Errorf("CMD_AGENT_INTERVAL: %q is not a number of seconds", v)
		}
		cfg.Interval = time.Duration(secs) * time.Second
	}
	cfg.Insecure = truthy(get("CMD_AGENT_INSECURE"))
	// Left out, it follows CMD_AGENT_INSECURE, which is what it was before the two were split: a site that set
	// that one for its BMCs keeps reading them, and can then turn the hub's check back on alone.
	if v := get("CMD_BMC_INSECURE"); v != "" {
		cfg.BMCInsecure = truthy(v)
	} else {
		cfg.BMCInsecure = cfg.Insecure
	}
	// on by default, and only an explicit value turns it off: a setting left out must not weaken anything
	if v := get("CMD_AGENT_MTLS"); v != "" {
		cfg.MTLS = truthy(v)
	}
	if v := get("CMD_AGENT_VPN"); v != "" {
		cfg.VPN = truthy(v)
	}
	if v := get("CMD_AGENT_CERT_FILE"); v != "" {
		cfg.CertFile = v
	}
	if v := get("CMD_AGENT_KEY_FILE"); v != "" {
		cfg.KeyFile = v
	}
	if v := get("CMD_AGENT_CA_FILE"); v != "" {
		cfg.CaFile = v
	}
	cfg.AgentURL = strings.TrimRight(get("CMD_AGENT_URL"), "/")
	if v := get("CMD_AGENT_URL_FILE"); v != "" {
		cfg.AgentURLFile = v
	}
	if v, set := fromFile["CMD_AGENT_LAST_SNAPSHOT"]; set || os.Getenv("CMD_AGENT_LAST_SNAPSHOT") != "" {
		if env := os.Getenv("CMD_AGENT_LAST_SNAPSHOT"); env != "" {
			v = env
		}
		// an explicit empty value is a decision, not a mistake: no comparison, no events
		cfg.LastSnapshotFile = v
	}
	if v := get("CMD_COLLECT_TARGETS"); v != "" {
		cfg.TargetsFile = v
	}
	cfg.CollectUser = get("CMD_COLLECT_USER")
	cfg.CollectCommunity = get("CMD_COLLECT_COMMUNITY")
	if v := get("CMD_COLLECT_PASSWORD_FILE"); v != "" {
		cfg.CollectPasswordFile = v
	}
	if v := get("CMD_AGENT_SOURCES"); v != "" {
		cfg.Sources = truthy(v)
	}
	// off unless this machine says otherwise; nothing the hub sends can turn it on
	cfg.Power = truthy(get("CMD_AGENT_POWER"))
	if v := get("CMD_AGENT_POWER_INTERVAL"); v != "" {
		secs, err := strconv.Atoi(v)
		if err != nil {
			return nil, fmt.Errorf("CMD_AGENT_POWER_INTERVAL: %q is not a number of seconds", v)
		}
		if secs < minPowerInterval {
			return nil, fmt.Errorf("CMD_AGENT_POWER_INTERVAL: %ds is too often — %ds is the floor", secs, minPowerInterval)
		}
		cfg.PowerInterval = time.Duration(secs) * time.Second
	}
	return cfg, nil
}

func (c *Config) override(hub, hostname, device string, interval time.Duration, insecure bool) {
	if hub != "" {
		c.HubURL = strings.TrimRight(hub, "/")
	}
	if hostname != "" {
		c.Hostname = hostname
	}
	if device != "" {
		c.Device = device
	}
	if interval > 0 {
		c.Interval = interval
	}
	if insecure {
		c.Insecure = true
	}
	if c.Interval < minInterval {
		c.Interval = minInterval
	}
}

// requireHub refuses to guess: a feature that is not configured is refused, not invented.
func (c *Config) requireHub() error {
	if c.HubURL == "" {
		return fmt.Errorf("the hub address is not set — CMD_HUB_URL in %s, --hub, or enrol first", defaultConfigFile)
	}
	if !strings.HasPrefix(c.HubURL, "http://") && !strings.HasPrefix(c.HubURL, "https://") {
		return fmt.Errorf("the hub address must start with http:// or https:// (got %q)", c.HubURL)
	}
	return nil
}

// readKeyValues parses a shell-style settings file. A missing file is not an error: the flags may carry
// everything. Only KEY=value lines are read; quotes around the value are dropped, # starts a comment.
func readKeyValues(path string) (map[string]string, error) {
	out := map[string]string{}
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return out, nil
		}
		return nil, err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, found := strings.Cut(line, "=")
		if !found {
			continue
		}
		value = strings.TrimSpace(value)
		value = strings.Trim(value, `"'`)
		out[strings.TrimSpace(key)] = value
	}
	return out, sc.Err()
}

func truthy(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "yes", "true", "on":
		return true
	}
	return false
}

// rememberedHub reads the hub this server was enrolled against. It is only consulted when nothing else
// says a hub: the settings file and the environment still win, so moving a server to another hub is done
// where an admin would expect to do it.
func rememberedHub(path string) string {
	if path == "" {
		return ""
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimRight(strings.TrimSpace(string(raw)), "/")
}

// rememberHub writes it down at enrolment. A failure here is not fatal — the server is enrolled either
// way — so the caller only says so and carries on.
// alignConfiguredHub brings CMD_HUB_URL in the settings file into line with the hub just enrolled
// against, and answers with the address it replaced ("" when there was nothing to change).
//
// The settings file outranks the remembered address — loadConfig reads the remembered one only when
// CMD_HUB_URL is empty — so a file left behind by an earlier install decides where this agent reports,
// whatever the enrolment said. That is how it looks from the outside: `enrol --hub <new>` prints
// "enrolled as …", and every run after it goes to the old hub, fails, and spools. The file is the
// agent's own settings, the address on the command line is what an admin just said out loud, and the
// two disagreeing silently is the worst of the three outcomes.
//
// Only that one line is touched; everything else in the file is left exactly as the admin wrote it.
func alignConfiguredHub(path, hub string) (string, error) {
	if path == "" || hub == "" {
		return "", nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil // a packaged install has no settings file: rememberHub is the whole story
		}
		return "", err
	}
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	lines := strings.Split(string(raw), "\n")
	old, found := "", false
	for i, line := range lines {
		if !strings.HasPrefix(strings.TrimSpace(line), "CMD_HUB_URL=") {
			continue
		}
		found = true
		old = strings.TrimRight(strings.TrimPrefix(strings.TrimSpace(line), "CMD_HUB_URL="), "/")
		lines[i] = "CMD_HUB_URL=" + hub
	}
	if !found || old == hub {
		return "", nil
	}
	return old, os.WriteFile(path, []byte(strings.Join(lines, "\n")), info.Mode().Perm())
}

func rememberHub(cfg *Config) error {
	if cfg.HubFile == "" || cfg.HubURL == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(cfg.HubFile), 0o750); err != nil {
		return err
	}
	return os.WriteFile(cfg.HubFile, []byte(cfg.HubURL+"\n"), 0o640)
}
