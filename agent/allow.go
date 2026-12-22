package main

// What CMD may do from this machine besides reading is the word of the machine's own administrator, given here and
// nowhere else: `cmd-agent fans on`, `cmd-agent backups on`.

import (
	"fmt"
	"os"
	"strings"
)

type allowance struct{ setting, note, on, off string }

var allowances = map[string]allowance{
	"fans": {
		fansSetting, "CMD may set the fan speed of the servers this machine reads (agent/fans.go)",
		"allowed: CMD may set the fan speed of the servers this machine reads. Turn it on for a server in CMD, on its Fans card.",
		"no longer allowed: fans held by CMD go back to automatic within half a minute",
	},
	"backups": {
		backupsSetting, "CMD may start backups on the Proxmox hosts this machine reads (agent/backups.go)",
		"allowed: CMD may start the backups planned on its Backups page on the Proxmox hosts this machine reads.",
		"no longer allowed: CMD starts no more backups from here; the copies already made stay",
	},
}

// allowedHere is asked every round, so that the command takes effect without a restart. The file decides over the
// environment: the service got its environment when it started.
func allowedHere(cfg *Config, setting string) bool {
	if file, err := readKeyValues(cfg.ConfigFile); err == nil {
		if v, ok := file[setting]; ok {
			return truthy(v)
		}
	}
	return truthy(os.Getenv(setting))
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
