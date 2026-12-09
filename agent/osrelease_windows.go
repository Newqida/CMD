//go:build windows

package main

import "strings"

// osRelease names the system the way Windows names itself: "Microsoft Windows Server 2022 Standard 10.0.20348".
// It comes from the same single call as the rest of the snapshot.
func osRelease() string {
	return strings.TrimSpace(cim().OS)
}
