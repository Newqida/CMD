package main

// What CMD may do from this machine besides reading. Everything here is off in CMD itself until an admin turns it on for
// a server or makes a plan; nothing has to be typed on the machine for that. The machine's own administrator has the last
// word all the same: `cmd-agent fans off`, `cmd-agent ports off`, `cmd-agent bmc-power off`,
// `cmd-agent backups off`, `cmd-agent update off` forbid it, whatever CMD asks.

import (
	"fmt"
	"os"
	"strings"
)

type allowance struct{ setting, note, on, off string }

var allowances = map[string]allowance{
	"fans": {
		fansSetting, "CMD may set the fan speed of the servers this machine reads (agent/fans.go)",
		"allowed: CMD may set the fan speed of the servers this machine reads. Turn it on for a server in CMD, Setup → Modules.",
		"no longer allowed: fans held by CMD go back to automatic within half a minute",
	},
	"backups": {
		backupsSetting, "CMD may start backups on the Proxmox hosts this machine reads (agent/backups.go)",
		"allowed: CMD may start the backups planned on its Backups page on the Proxmox hosts this machine reads.",
		"no longer allowed: CMD starts no more backups from here; the copies already made stay",
	},
	"ports": {
		portsSetting, "CMD may change the settings of the ports of the switches this machine reads (agent/switchset.go)",
		"allowed: an admin may change the settings of a switch's ports in CMD, on the page of that switch.",
		"no longer allowed: CMD only reads the switches this machine reaches",
	},
	"bmc-power": {
		bmcPowerSetting, "CMD may turn on and restart the servers whose controllers this machine reads (agent/bmcpower.go)",
		"allowed: an admin may turn on, turn off and restart in CMD the servers whose iDRAC / iLO this machine reads.",
		"no longer allowed: CMD only reads the controllers this machine reaches",
	},
	"update": {
		updateSetting, "CMD may have this machine fetch a newer agent from its hub (agent/selfupdate.go)",
		"allowed: an admin may update this agent from CMD (Settings → Agents).",
		"no longer allowed: this agent is updated by hand only (/usr/local/bin/cmd-agent-update)",
	},
}

// allowedHere is asked every round, so that the command takes effect without a restart. The file decides over the
// environment: the service got its environment when it started. Nothing said at all is a yes.
func allowedHere(cfg *Config, setting string) bool {
	if file, err := readKeyValues(cfg.ConfigFile); err == nil {
		if v, ok := file[setting]; ok {
			return v == "" || truthy(v)
		}
	}
	v := os.Getenv(setting)
	return v == "" || truthy(v)
}

func setAllowed(cfg *Config, what string, words []string) error {
	a, ok := allowances[what]
	if !ok || len(words) != 1 || (words[0] != "on" && words[0] != "off") {
		return fmt.Errorf("say `cmd-agent %s on` or `cmd-agent %s off`", what, what)
	}
	raw, err := os.ReadFile(cfg.ConfigFile)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	line, found := a.setting+"="+words[0], false
	lines := strings.Split(strings.TrimRight(string(raw), "\n"), "\n")
	for i, l := range lines {
		if strings.HasPrefix(strings.TrimSpace(l), a.setting+"=") {
			lines[i], found = line, true
		}
	}
	if !found {
		lines = append(lines, "", "# "+a.note, line)
	}
	mode := os.FileMode(0o600)
	if st, err := os.Stat(cfg.ConfigFile); err == nil {
		mode = st.Mode().Perm()
	}
	if err := os.WriteFile(cfg.ConfigFile, []byte(strings.TrimLeft(strings.Join(lines, "\n"), "\n")+"\n"), mode); err != nil {
		return err
	}
	if words[0] == "on" {
		fmt.Println(a.on)
	} else {
		fmt.Println(a.off)
	}
	return nil
}
