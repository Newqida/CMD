package main

import (
	"encoding/json"
	"os/exec"
	"strings"
	"time"
)

// SMART health, when smartctl is installed. Two shapes are handled: the JSON of smartctl 7+ and the plain
// text of the 6.x that old distributions still ship. A disk behind a RAID controller usually answers
// neither — it stays without health, which the hub shows as "not available" rather than "fine".
const smartTimeout = 10 * time.Second

type smartJSON struct {
	ModelName    string `json:"model_name"`
	SerialNumber string `json:"serial_number"`
	SmartStatus  struct {
		Passed bool `json:"passed"`
	} `json:"smart_status"`
}

func smartctlPath() string {
	path, err := exec.LookPath("smartctl")
	if err != nil {
		return ""
	}
	return path
}

// fillFromSmartctl adds health, and the model and serial when the platform's own data did not have them.
// `dev` is how smartctl names this disk — /dev/sda on Linux, /dev/pd0 on Windows — because only the caller
// knows how the disk it just read is addressed.
func fillFromSmartctl(smartctl string, dev string, d *Disk) {
	if out, ok := runSmartctl(smartctl, "-H", "-i", "-j", dev); ok {
		var parsed smartJSON
		if err := json.Unmarshal(out, &parsed); err == nil && (parsed.SerialNumber != "" || parsed.ModelName != "") {
			if d.Serial == "" {
				d.Serial = strings.TrimSpace(parsed.SerialNumber)
			}
			if d.Model == "" {
				d.Model = strings.TrimSpace(parsed.ModelName)
			}
			d.Health = health(parsed.SmartStatus.Passed)
			return
		}
	}
	// smartctl 6.x: no JSON, so read the words it prints
	out, ok := runSmartctl(smartctl, "-H", "-i", dev)
	if !ok {
		return
	}
	text := string(out)
	for _, line := range strings.Split(text, "\n") {
		key, value, found := strings.Cut(line, ":")
		if !found {
			continue
		}
		key, value = strings.TrimSpace(key), strings.TrimSpace(value)
		switch {
		case d.Serial == "" && strings.EqualFold(key, "Serial Number"):
			d.Serial = value
		case d.Model == "" && (strings.EqualFold(key, "Device Model") || strings.EqualFold(key, "Model Number") || strings.EqualFold(key, "Product")):
			d.Model = value
		}
	}
	switch {
	case strings.Contains(text, "PASSED"), strings.Contains(text, "OK"):
		d.Health = "ok"
	case strings.Contains(text, "FAILED"), strings.Contains(text, "FAILURE"):
		d.Health = "fail"
	}
}

// runSmartctl never fails the snapshot: smartctl exits non-zero for warnings too, so output is used
// whenever there is any, and a hanging call is cut off.
func runSmartctl(smartctl string, args ...string) ([]byte, bool) {
	done := make(chan struct{})
	cmd := exec.Command(smartctl, args...)
	var out []byte
	var err error
	go func() {
		out, err = cmd.Output()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(smartTimeout):
		_ = cmd.Process.Kill()
		return nil, false
	}
	if len(out) == 0 && err != nil {
		return nil, false
	}
	return out, true
}

func health(passed bool) string {
	if passed {
		return "ok"
	}
	return "fail"
}
