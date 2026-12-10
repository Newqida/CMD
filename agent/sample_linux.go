//go:build linux

package main

// What this Linux machine itself is willing to say, for a sample (sample.go).
//
// The agent reads a handful of fields from these sources (inventory_linux.go, smart.go). A machine whose
// disks sit behind a RAID controller, or whose firmware spells a field somewhere unusual, cannot be
// supported from here — somebody has to see the source as it is. That is what this writes down.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	sampleCmdTimeout = 20 * time.Second
	sampleMaxDisks   = 12
	// a text source that runs away with itself is cut: a sample is read by a person
	sampleMaxText = 256 << 10
)

func localSources() []SampleSource {
	sources := []SampleSource{
		runText("dmidecode -t system -t baseboard -t chassis -t bios", "dmidecode",
			"-t", "system", "-t", "baseboard", "-t", "chassis", "-t", "bios"),
		dirValues("/sys/class/dmi/id", "/sys/class/dmi/id — what the kernel read out of SMBIOS"),
		blockSource(),
		netSource(),
		runJSON("lsblk -J -O — every field lsblk knows about every disk", "lsblk", "-J", "-O"),
	}
	sources = append(sources, smartSources()...)
	return sources
}

// runText runs a tool and keeps its output as text. A tool that is not installed is a "missing" source with
// that said plainly: CMD works without dmidecode, and a sample must not suggest otherwise.
func runText(name, binary string, args ...string) SampleSource {
	path, err := exec.LookPath(binary)
	if err != nil {
		return missingSource(name, binary+" is not installed on this machine")
	}
	out, err := runTool(path, args...)
	if err != nil {
		return failedSource(name, err)
	}
	if len(strings.TrimSpace(string(out))) == 0 {
		return emptySource(name)
	}
	source := okSource(name)
	source.Text = cut(string(out))
	return source
}

func runJSON(name, binary string, args ...string) SampleSource {
	path, err := exec.LookPath(binary)
	if err != nil {
		return missingSource(name, binary+" is not installed on this machine")
	}
	out, err := runTool(path, args...)
	if err != nil {
		return failedSource(name, err)
	}
	if len(out) == 0 {
		return emptySource(name)
	}
	source := okSource(name)
	source.JSON = out
	return source
}

// runTool keeps what the tool said on the error stream as well: "exit status 1" explains nothing, while
// "/dev/mem: Operation not permitted" tells a reader at once that this is a container, not a bare machine.
func runTool(path string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), sampleCmdTimeout)
	defer cancel()
	var stderr bytes.Buffer
	cmdline := exec.CommandContext(ctx, path, args...)
	cmdline.Stderr = &stderr
	out, err := cmdline.Output()
	if err != nil {
		if said := firstLine(stderr.String()); said != "" {
			return nil, fmt.Errorf("%v: %s", err, said)
		}
		return nil, err
	}
	return out, nil
}

func firstLine(s string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(s), "\n")
	return strings.TrimSpace(line)
}

// dirValues writes down a directory of one-line files — which is what /sys is. Unreadable files are listed
// as unreadable: on many machines the chassis serial is root-only, and that is worth knowing.
func dirValues(dir, name string) SampleSource {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return missingSource(name, err.Error())
	}
	lines := []string{}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		path := filepath.Join(dir, e.Name())
		raw, err := os.ReadFile(path)
		if err != nil {
			lines = append(lines, fmt.Sprintf("%s: <could not be read: %v>", e.Name(), err))
			continue
		}
		lines = append(lines, fmt.Sprintf("%s: %s", e.Name(), strings.TrimSpace(string(raw))))
	}
	if len(lines) == 0 {
		return emptySource(name)
	}
	sort.Strings(lines)
	source := okSource(name)
	source.Text = cut(strings.Join(lines, "\n"))
	return source
}

// blockSource walks /sys/block the way the agent does, but writes down every field it passes rather than the
// five it keeps. This is where a disk behind a controller shows what it does and does not expose.
func blockSource() SampleSource {
	const name = "/sys/block — disks as the kernel sees them"
	entries, err := os.ReadDir("/sys/block")
	if err != nil {
		return missingSource(name, err.Error())
	}
	blocks := []string{}
	for _, e := range entries {
		if skipBlockDevice(e.Name()) {
			continue
		}
		dir := filepath.Join("/sys/block", e.Name())
		fields := []string{"device/model", "device/vendor", "device/serial", "device/rev", "device/state",
			"size", "queue/rotational", "queue/logical_block_size", "removable", "device/wwid"}
		lines := []string{e.Name() + ":"}
		for _, f := range fields {
			if v := readFile(filepath.Join(dir, f)); v != "" {
				lines = append(lines, "  "+f+": "+v)
			}
		}
		if links := diskLinks(e.Name()); len(links) > 0 {
			lines = append(lines, "  /dev/disk/by-id: "+strings.Join(links, ", "))
		}
		blocks = append(blocks, strings.Join(lines, "\n"))
	}
	if len(blocks) == 0 {
		return emptySource(name)
	}
	source := okSource(name)
	source.Text = cut(strings.Join(blocks, "\n\n"))
	return source
}

// diskLinks lists the by-id names of one disk: the WWN lives here and nowhere else on many controllers.
func diskLinks(disk string) []string {
	entries, err := os.ReadDir("/dev/disk/by-id")
	if err != nil {
		return nil
	}
	out := []string{}
	for _, e := range entries {
		target, err := os.Readlink(filepath.Join("/dev/disk/by-id", e.Name()))
		if err != nil {
			continue
		}
		if filepath.Base(target) == disk {
			out = append(out, e.Name())
		}
	}
	sort.Strings(out)
	return out
}

func netSource() SampleSource {
	const name = "/sys/class/net — cards, their MAC and link state"
	entries, err := os.ReadDir("/sys/class/net")
	if err != nil {
		return missingSource(name, err.Error())
	}
	lines := []string{}
	for _, e := range entries {
		dir := filepath.Join("/sys/class/net", e.Name())
		block := []string{e.Name() + ":"}
		for _, f := range []string{"address", "operstate", "speed", "mtu", "type", "device/vendor", "device/device"} {
			if v := readFile(filepath.Join(dir, f)); v != "" {
				block = append(block, "  "+f+": "+v)
			}
		}
		lines = append(lines, strings.Join(block, "\n"))
	}
	if len(lines) == 0 {
		return emptySource(name)
	}
	source := okSource(name)
	source.Text = cut(strings.Join(lines, "\n\n"))
	return source
}

// smartSources keeps smartctl's own JSON per disk — the whole of it, not the one verdict CMD reads. The
// attributes are what tells a reader whether this model reports health at all, and under which name.
func smartSources() []SampleSource {
	smartctl := smartctlPath()
	if smartctl == "" {
		return []SampleSource{missingSource("smartctl --json -a (per disk)", "smartmontools is not installed")}
	}
	entries, err := os.ReadDir("/sys/block")
	if err != nil {
		return []SampleSource{missingSource("smartctl --json -a (per disk)", err.Error())}
	}
	out := []SampleSource{}
	for _, e := range entries {
		if skipBlockDevice(e.Name()) || len(out) >= sampleMaxDisks {
			continue
		}
		dev := "/dev/" + e.Name()
		name := "smartctl --json -a " + dev
		raw, ok := runSmartctl(smartctl, "--json=c", "-a", dev)
		if !ok || len(raw) == 0 {
			out = append(out, failedSource(name, fmt.Errorf("smartctl said nothing usable about this disk")))
			continue
		}
		// smartctl answers in JSON even when it could not open the device at all (in a container, say).
		// That is not an answer about a disk, and a sample that calls it one would mislead.
		if why := smartctlComplaint(raw); why != "" {
			out = append(out, failedSource(name, fmt.Errorf("%s", why)))
			continue
		}
		source := okSource(name)
		source.JSON = raw
		out = append(out, source)
	}
	if len(out) == 0 {
		return []SampleSource{emptySource("smartctl --json -a (per disk)")}
	}
	return out
}

// smartctlComplaint returns what smartctl complained about when it did not actually read a disk: no device
// section in the answer means the device was never opened.
func smartctlComplaint(raw []byte) string {
	var parsed struct {
		Smartctl struct {
			ExitStatus int `json:"exit_status"`
			Messages   []struct {
				Severity string `json:"severity"`
				String   string `json:"string"`
			} `json:"messages"`
		} `json:"smartctl"`
		Device *json.RawMessage `json:"device"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return ""
	}
	if parsed.Device != nil {
		return ""
	}
	for _, m := range parsed.Smartctl.Messages {
		if m.String != "" {
			return m.String
		}
	}
	if parsed.Smartctl.ExitStatus != 0 {
		return fmt.Sprintf("smartctl ended with status %d and said nothing about the disk", parsed.Smartctl.ExitStatus)
	}
	return ""
}

func cut(text string) string {
	if len(text) <= sampleMaxText {
		return text
	}
	return text[:sampleMaxText] + "\n… cut here: the rest is longer than a sample needs"
}

// remoteWindowsSample: reading another machine over WinRM needs PowerShell, which means a Windows collector.
func remoteWindowsSample(host, _, _ string) []SampleSource {
	return []SampleSource{missingSource("WMI/WinRM of "+host,
		"a Windows machine is sampled from a Windows collector — run this command there, or use redfish:// for its BMC")}
}
