//go:build windows

package main

// What a Windows machine is willing to say, for a sample (sample.go) — this machine, or another machine of
// the site read over WinRM.
//
// The snapshot keeps five fields out of three classes (inventory_windows.go). A server whose disks sit
// behind a storage controller, a machine with fans and temperature probes CMD does not read yet, a vendor
// that spells the service tag in SerialNumber of one class and in SKU of another: all of that is settled by
// looking at the classes whole, which is what this writes down.

import (
	"encoding/json"
	"fmt"
	"strings"
)

// The classes worth a look, each with the reason. A class a Windows version does not have answers nothing,
// and that is recorded as "empty" rather than dropped — "this Windows does not have it" is information.
var sampleClasses = []struct {
	class     string
	namespace string
	why       string
}{
	{"Win32_ComputerSystem", "", "the machine: vendor, model, memory, domain"},
	{"Win32_ComputerSystemProduct", "", "the SMBIOS product: UUID and the serial most vendors use"},
	{"Win32_BIOS", "", "firmware and the serial some vendors put only here"},
	{"Win32_BaseBoard", "", "the board, where a chassis serial sometimes hides"},
	{"Win32_SystemEnclosure", "", "the chassis: asset tag, type, lock state"},
	{"Win32_DiskDrive", "", "disks as Windows sees them — the virtual disk, behind a controller"},
	{"Win32_PhysicalMemory", "", "memory per slot: what a capacity report would need"},
	{"Win32_Processor", "", "processors: sockets, cores, model"},
	{"Win32_NetworkAdapter", "", "cards, including the virtual ones CMD filters out"},
	{"Win32_Fan", "", "fans, where the platform exposes them at all"},
	{"Win32_TemperatureProbe", "", "temperature probes, same"},
	{"MSFT_PhysicalDisk", "root/Microsoft/Windows/Storage", "the storage stack's own view: media type, bus, health"},
	{"MSStorageDriver_FailurePredictStatus", "root/wmi", "SMART as the Windows driver reports it, without smartctl"},
}

func localSources() []SampleSource { return windowsSources(nil) }

func remoteWindowsSample(host, user, password string) []SampleSource {
	return windowsSources(&target{Host: host, User: user, Password: password})
}

func windowsSources(t *target) []SampleSource {
	sources := []SampleSource{cmdAnswerSource(t)}
	for _, c := range sampleClasses {
		sources = append(sources, classSource(t, c.class, c.namespace, c.why))
	}
	sources = append(sources, smartctlSource(t))
	return sources
}

// cmdAnswerSource keeps the snapshot answer itself: what CMD actually receives from this machine today.
// Having it beside the raw classes is what lets somebody see which field CMD chose and which it missed.
func cmdAnswerSource(t *target) SampleSource {
	const name = "the snapshot answer CMD reads today (one PowerShell call)"
	out, err := runPowerShell(t, cimScript)
	if err != nil {
		return failedSource(name, err)
	}
	if len(strings.TrimSpace(string(out))) == 0 {
		return emptySource(name)
	}
	source := okSource(name)
	if json.Valid(out) {
		source.JSON = out
		return source
	}
	source.Text = string(out)
	return source
}

func classSource(t *target, class, namespace, why string) SampleSource {
	name := class
	if namespace != "" {
		name = namespace + ":" + class
	}
	name += " — " + why

	ask := "Get-CmdCim " + class
	if namespace != "" {
		// a namespaced class does not go through the shared helper: WinRM and the older path take the
		// namespace differently, and the helper exists for the ordinary case
		ask = fmt.Sprintf("Get-CimInstance -ClassName %s -Namespace %s", class, namespace)
		if t != nil {
			ask += " -CimSession $cmdSession"
		}
	}
	script := cimPreamble + "\n@(" + ask + ") | Select-Object * -ExcludeProperty CimClass,CimInstanceProperties,CimSystemProperties,Scope,Path,Options,ClassPath,Properties,SystemProperties,Qualifiers,Site,Container | ConvertTo-Json -Depth 4 -Compress\n"

	out, err := runPowerShell(t, script)
	if err != nil {
		return failedSource(name, err)
	}
	trimmed := strings.TrimSpace(string(out))
	if trimmed == "" || trimmed == "null" || trimmed == "[]" {
		return emptySource(name)
	}
	source := okSource(name)
	if json.Valid([]byte(trimmed)) {
		source.JSON = json.RawMessage(trimmed)
		return source
	}
	source.Text = trimmed
	return source
}

// smartctlSource is for the machine running the command only: smartmontools reads the disks of the machine
// it is installed on, and a sample must not pretend otherwise.
func smartctlSource(t *target) SampleSource {
	const name = "smartctl --json --scan-open plus -a per disk"
	if t != nil {
		return missingSource(name, "smartctl reads the disks of the machine it runs on — sample that machine from itself")
	}
	smartctl := smartctlPath()
	if smartctl == "" {
		return missingSource(name, "smartmontools is not installed on this machine")
	}
	scan, ok := runSmartctl(smartctl, "--json=c", "--scan-open")
	if !ok || len(scan) == 0 {
		return failedSource(name, fmt.Errorf("smartctl could not list the disks"))
	}
	var parsed struct {
		Devices []struct {
			Name string `json:"name"`
			Type string `json:"type"`
		} `json:"devices"`
	}
	if err := json.Unmarshal(scan, &parsed); err != nil {
		return failedSource(name, err)
	}
	answers := map[string]json.RawMessage{"scan": json.RawMessage(scan)}
	for i, d := range parsed.Devices {
		if i >= sampleMaxDisks {
			break
		}
		args := []string{"--json=c", "-a", d.Name}
		if d.Type != "" {
			args = append(args, "-d", d.Type)
		}
		if raw, ok := runSmartctl(smartctl, args...); ok && len(raw) > 0 {
			answers[d.Name] = json.RawMessage(raw)
		}
	}
	source := okSource(name)
	source.JSON = json.RawMessage(mustJSON(answers))
	return source
}

// sampleMaxDisks is the cap the Linux side also uses; a sample of twelve disks is already more than enough
// to see how this controller reports them.
const sampleMaxDisks = 12
