//go:build darwin

package main

// What this Mac itself is willing to say, for a sample (sample.go).
//
// The agent reads a handful of fields from these sources (inventory_darwin.go, smart.go). A Mac whose
// disks sit behind a dock, or a virtual machine that spells a field somewhere unusual, cannot be supported
// from here — somebody has to see the source as it is. That is what this writes down.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

const (
	sampleCmdTimeout = 20 * time.Second
	// a text source that runs away with itself is cut: a sample is read by a person
	sampleMaxText = 256 << 10
)

// The four tools a Mac answers with, in the order a person would run them: what the machine is, what its
// disks are, what its network ports are, and what SMART says where smartctl was installed by hand.
func localSources() []SampleSource {
	sources := []SampleSource{
		runJSON("system_profiler SPHardwareDataType — the machine, its serial and its memory", "system_profiler",
			"-json", "SPHardwareDataType"),
		runText("sysctl hw machdep.cpu — model, cores, memory as the kernel has them", "sysctl",
			"hw.model", "hw.ncpu", "hw.memsize", "machdep.cpu.brand_string"),
		runText("ioreg IOPlatformExpertDevice — the serial and the hardware UUID", "ioreg",
			"-rd1", "-c", "IOPlatformExpertDevice"),
		runText("diskutil info -all — every disk and volume, as the agent reads them", "diskutil", "info", "-all"),
		runJSON("system_profiler SPNVMeDataType SPStorageDataType — disks with their firmware", "system_profiler",
			"-json", "SPNVMeDataType", "SPStorageDataType"),
		runText("networksetup -listallhardwareports — the ports, named as macOS names them", "networksetup",
			"-listallhardwareports"),
	}
	sources = append(sources, darwinSmartSources()...)
	return sources
}

// runText runs a tool and keeps its output as text. A tool that is not installed is a "missing" source with
// that said plainly: CMD works without smartctl, and a sample must not suggest otherwise.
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
	// system_profiler answers with JSON when asked, but an older macOS answers with an error on stdout;
	// a source that says it is JSON and is not would break the page that reads the sample.
	if !json.Valid(out) {
		source := okSource(name)
		source.Text = cut(string(out))
		return source
	}
	source := okSource(name)
	source.JSON = out
	return source
}

// runTool keeps what the tool said on the error stream as well: "exit status 1" explains nothing, while
// "Unable to find disk for disk0" tells a reader at once what was asked and what was not there.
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

func cut(text string) string {
	if len(text) <= sampleMaxText {
		return text
	}
	return text[:sampleMaxText] + "\n… cut here: the source is longer than a person needs to read\n"
}

// SMART, for the disks the agent found. smartctl is not part of macOS — it arrives with Homebrew, if at
// all — so its absence is one line rather than a source per disk.
func darwinSmartSources() []SampleSource {
	smartctl := smartctlPath()
	if smartctl == "" {
		return []SampleSource{missingSource("smartctl -x — SMART as the disk reports it",
			"smartctl is not installed (brew install smartmontools)")}
	}
	sources := []SampleSource{}
	for _, disk := range disks() {
		name := "smartctl -x /dev/" + disk.Name
		out, err := runTool(smartctl, "-x", "/dev/"+disk.Name)
		if err != nil {
			// A disk behind USB usually refuses, and that is worth writing down rather than hiding.
			if said := strings.TrimSpace(string(out)); said != "" {
				source := okSource(name)
				source.Note = err.Error()
				source.Text = cut(said)
				sources = append(sources, source)
				continue
			}
			sources = append(sources, failedSource(name, err))
			continue
		}
		source := okSource(name)
		source.Text = cut(string(out))
		sources = append(sources, source)
	}
	return sources
}

// Reading another machine from a Mac: the same answer collectMachine gives, in the shape the sample page
// expects. A Windows box is read by a Windows agent (machine_darwin.go).
func remoteWindowsSample(host, _, _ string) []SampleSource {
	return []SampleSource{missingSource("WinRM "+host,
		"reading a Windows machine needs the Windows build of the agent")}
}
