//go:build darwin

package main

// What a Mac can say about itself without touching the network. Where Linux reads /sys and Windows asks
// WMI, macOS answers through a handful of tools that have been there for twenty years: sysctl for the
// model, ioreg for the serial the warranty is written against, diskutil for the disks.

import (
	"context"
	"net"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const darwinToolTimeout = 15 * time.Second

// Interfaces that are not a socket anyone plugs a cable into: tunnels, bridges, Apple's own peer-to-peer
// radios, the ones virtualisation adds. A Mac has a dozen of these and none of them is an inventory fact.
var darwinVirtualNIC = []string{"utun", "awdl", "llw", "bridge", "gif", "stf", "ap", "vmenet", "anpi", "lo"}

// darwinRun runs one of those tools and gives back its output. A tool that is missing or refuses is not an
// error worth stopping a snapshot for: the field it would have filled stays empty, which the hub shows as
// "not available" rather than as something wrong.
func darwinRun(binary string, args ...string) string {
	path, err := exec.LookPath(binary)
	if err != nil {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), darwinToolTimeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, path, args...).Output()
	if err != nil {
		return ""
	}
	return string(out)
}

func systemInfo() SystemInfo {
	info := SystemInfo{
		// Apple is the only vendor that sells a Mac. On a virtual machine or a PC running macOS the model
		// below says so plainly ("VMware7,1", "iMacPro1,1" on a Hackintosh), which is the honest answer.
		Vendor: "Apple Inc.",
		Model:  strings.TrimSpace(darwinRun("sysctl", "-n", "hw.model")),
	}
	// The registry entry that holds the two identifiers Apple itself uses: the serial on the box and the
	// hardware UUID. Printed as `"IOPlatformSerialNumber" = "C02XXXXXXXXX"`, which is why it is read as
	// quoted values rather than parsed as a tree.
	for _, line := range strings.Split(darwinRun("ioreg", "-rd1", "-c", "IOPlatformExpertDevice"), "\n") {
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		key = strings.Trim(strings.TrimSpace(key), `"`)
		value = strings.Trim(strings.TrimSpace(value), `"`)
		switch key {
		case "IOPlatformSerialNumber":
			info.Serial = value
		case "IOPlatformUUID":
			info.UUID = value
		}
	}
	return info
}

func interfaces() []Interface {
	found := []Interface{}
	// Go's own list is the list ifconfig prints, without parsing anybody's output: every interface with
	// its hardware address and whether it is up.
	ifaces, err := net.Interfaces()
	if err != nil {
		return found
	}
	for _, iface := range ifaces {
		mac := iface.HardwareAddr.String()
		if mac == "" || hasPrefixAny(iface.Name, darwinVirtualNIC) {
			continue
		}
		state := "down"
		if iface.Flags&net.FlagUp != 0 {
			state = "up"
		}
		found = append(found, Interface{Name: iface.Name, MAC: mac, State: state})
	}
	return found
}

func hasPrefixAny(name string, prefixes []string) bool {
	for _, prefix := range prefixes {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}

// disks reads `diskutil info -all`: blocks of "Key: Value" separated by a line of asterisks, one block per
// disk and per volume. Only whole physical disks are inventory — a volume, a container and a disk image are
// not iron, and APFS gives a Mac several of each.
func disks() []Disk {
	smartctl := smartctlPath()
	found := []Disk{}
	for _, block := range strings.Split(darwinRun("diskutil", "info", "-all"), "**********") {
		values := map[string]string{}
		for _, line := range strings.Split(block, "\n") {
			key, value, ok := strings.Cut(line, ":")
			if !ok {
				continue
			}
			values[strings.TrimSpace(key)] = strings.TrimSpace(value)
		}
		name := values["Device Identifier"]
		if name == "" || values["Whole"] != "Yes" {
			continue
		}
		if values["Virtual"] == "Yes" || values["Disk / Partition Type"] == "Disk Image" {
			continue
		}
		disk := Disk{
			Name:  name,
			Model: values["Device / Media Name"],
			// Spinning disks are a rarity on a Mac and an external one is not: "Solid State: No" is what
			// an ordinary USB drive says, and it is the same question Linux answers with /sys rotational.
			Rotational: values["Solid State"] == "No",
			SizeBytes:  darwinSize(values["Disk Size"]),
		}
		if smartctl != "" {
			// smartctl on a Mac addresses a disk the way diskutil names it, under /dev.
			fillFromSmartctl(smartctl, "/dev/"+name, &disk)
		}
		found = append(found, disk)
	}
	return found
}

// darwinSize takes the byte count out of a line like "500.3 GB (500277792768 Bytes) (exactly …)". The
// rounded number before the brackets is for people; the exact one in them is the fact.
func darwinSize(value string) int64 {
	_, rest, ok := strings.Cut(value, "(")
	if !ok {
		return 0
	}
	digits, _, ok := strings.Cut(rest, " ")
	if !ok {
		return 0
	}
	size, err := strconv.ParseInt(strings.TrimSpace(digits), 10, 64)
	if err != nil {
		return 0
	}
	return size
}

// virtKind is answered on Linux only: elsewhere the hub knows a virtual machine by the maker its firmware names.
func virtKind() string { return "" }

// parts of a Mac are soldered together: the chip is the one worth naming.
func parts() []Part {
	if chip := partText(darwinRun("sysctl", "-n", "machdep.cpu.brand_string")); chip != "" {
		return []Part{{Kind: "cpu", Slot: "CPU", Model: chip}}
	}
	return nil
}
