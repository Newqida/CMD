package main

import (
	"bufio"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Where the settings, the spool and this server's own token live is platform business: paths_linux.go and
// paths_windows.go say it. Everything else about the settings is the same on both.
const (
	defaultInterval = time.Hour
	minInterval     = time.Minute
)

// Config comes from the settings file, then the environment, then the flags — later wins.
// The same KEY=value shape every CMD host script uses (CONVENTIONS.md).
type Config struct {
	HubURL    string
	Hostname  string
	Device    string
	Interval  time.Duration
	SpoolDir  string
	TokenFile string
	Insecure  bool

	// The collector: machines of this site that cannot report themselves. TargetsFile lists them;
	// CollectUser is the account that may read them, and its password lives in a file of its own so that
	// the settings stay readable while the password does not.
	TargetsFile         string
	CollectUser         string
	CollectPasswordFile string
	// the SNMP community a switch, a UPS or a PDU is read with, when its own line does not say one
	CollectCommunity string
}

func loadConfig(path string) (*Config, error) {
	cfg := &Config{
		Interval:            defaultInterval,
		SpoolDir:            defaultSpoolDir,
		TokenFile:           defaultTokenFile,
		TargetsFile:         defaultTargetsFile,
		CollectPasswordFile: defaultCollectPasswordFile,
	}
	fromFile, err := readKeyValues(path)
	if err != nil {
		return nil, err
	}
	get := func(key string) string {
		if v := os.Getenv(key); v != "" {
			return v
		}
		return fromFile[key]
	}
	cfg.HubURL = strings.TrimRight(get("CMD_HUB_URL"), "/")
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
	if v := get("CMD_COLLECT_TARGETS"); v != "" {
		cfg.TargetsFile = v
	}
	cfg.CollectUser = get("CMD_COLLECT_USER")
	cfg.CollectCommunity = get("CMD_COLLECT_COMMUNITY")
	if v := get("CMD_COLLECT_PASSWORD_FILE"); v != "" {
		cfg.CollectPasswordFile = v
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
		return fmt.Errorf("the hub address is not set — CMD_HUB_URL in %s or --hub", defaultConfigFile)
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
