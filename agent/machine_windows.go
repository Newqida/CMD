//go:build windows

package main

// Reading another Windows machine: the same single query the agent runs on itself, asked over WinRM with
// the account the collector was given.
func collectMachine(_ *Config, host, user, password string) (*Snapshot, error) {
	return snapshotOf(&target{Host: host, User: user, Password: password}, "")
}
