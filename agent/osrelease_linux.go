//go:build linux

package main

import (
	"os"
	"os/exec"
	"strings"
)

// osRelease names the distribution the way its own files do, for the agent list in CMD.
func osRelease() string {
	if v := proxmoxRelease(); v != "" {
		return v
	}
	values, err := readKeyValues("/etc/os-release")
	if err == nil {
		if v := values["PRETTY_NAME"]; v != "" {
			return v
		}
		if v := values["NAME"]; v != "" {
			return strings.TrimSpace(v + " " + values["VERSION_ID"])
		}
	}
	if v := readFile("/etc/redhat-release"); v != "" {
		return v
	}
	if v := readFile("/etc/debian_version"); v != "" {
		return "Debian " + v
	}
	return ""
}

// proxmoxRelease: Proxmox is installed on Debian and leaves Debian's name in /etc/os-release. Its own is in its package.
func proxmoxRelease() string {
	for _, p := range [][3]string{
		{"/usr/bin/pveversion", "pve-manager", "Proxmox VE"},
		{"/usr/sbin/proxmox-backup-manager", "proxmox-backup-server", "Proxmox Backup Server"},
		{"/usr/bin/pmgversion", "pmg-api", "Proxmox Mail Gateway"},
	} {
		if _, err := os.Stat(p[0]); err != nil {
			continue
		}
		out, _ := exec.Command("dpkg-query", "-W", "-f", "${Version}", p[1]).Output()
		return strings.TrimSpace(p[2] + " " + packageVersion(string(out)))
	}
	return ""
}

// packageVersion: "9.2.21-1" → "9.2.21"
func packageVersion(v string) string {
	v, _, _ = strings.Cut(strings.TrimSpace(v), "-")
	return v
}
