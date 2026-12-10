//go:build linux

package main

// Where the agent keeps its things on Linux: the same places every CMD host script uses.
const (
	defaultConfigFile = "/etc/default/cmd-agent"
	defaultSpoolDir   = "/var/lib/cmd-agent/spool"
	defaultTokenFile  = "/var/lib/cmd-agent/token"
)

// Its own key, the certificate the hub signed and the hub's CA (platform/protocols.md, «Взаимный TLS»).
// Next to the token on purpose: one directory to back up, one directory to wipe when a server leaves.
const (
	defaultCertFile     = "/var/lib/cmd-agent/client.crt"
	defaultKeyFile      = "/var/lib/cmd-agent/client.key"
	defaultCaFile       = "/var/lib/cmd-agent/hub-ca.crt"
	defaultAgentURLFile = "/var/lib/cmd-agent/hub-mtls-url"
	defaultHubFile      = "/var/lib/cmd-agent/hub"
)

// The last snapshot the hub was actually told about: what the next one is compared against, so that a
// change gets a moment of its own (events.go). Next to the spool, because it is the same kind of memory.
const defaultLastSnapshotFile = "/var/lib/cmd-agent/last-snapshot.json"

// The collector's own files. On Linux the collector cannot read a Windows machine yet (see
// collect_linux.go), but the paths exist so that the settings file is the same on both platforms.
const (
	defaultTargetsFile         = "/etc/cmd-agent/targets.conf"
	defaultCollectPasswordFile = "/etc/cmd-agent/collect-password"
)
