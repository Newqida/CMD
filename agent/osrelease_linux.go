//go:build linux

package main

import "strings"

// osRelease names the distribution the way its own files do, for the agent list in CMD.
func osRelease() string {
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
