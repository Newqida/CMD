//go:build darwin

package main

import "strings"

// osRelease names the system the way macOS names itself: "macOS 15.1 (24B83)". sw_vers is the one tool
// every macOS since Jaguar has, and it is the same answer Apple's own About This Mac shows.
func osRelease() string {
	name := strings.TrimSpace(darwinRun("sw_vers", "-productName"))
	version := strings.TrimSpace(darwinRun("sw_vers", "-productVersion"))
	build := strings.TrimSpace(darwinRun("sw_vers", "-buildVersion"))
	out := strings.TrimSpace(name + " " + version)
	if out == "" {
		return ""
	}
	if build != "" {
		out += " (" + build + ")"
	}
	return out
}
