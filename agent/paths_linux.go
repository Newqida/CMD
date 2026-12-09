//go:build linux

package main

// Where the agent keeps its things on Linux: the same places every CMD host script uses.
const (
	defaultConfigFile = "/etc/default/cmd-agent"
	defaultSpoolDir   = "/var/lib/cmd-agent/spool"
	defaultTokenFile  = "/var/lib/cmd-agent/token"
)

// The collector's own files. On Linux the collector cannot read a Windows machine yet (see
// collect_linux.go), but the paths exist so that the settings file is the same on both platforms.
const (
	defaultTargetsFile         = "/etc/cmd-agent/targets.conf"
	defaultCollectPasswordFile = "/etc/cmd-agent/collect-password"
)
