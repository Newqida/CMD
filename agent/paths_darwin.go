//go:build darwin

package main

// Where the agent keeps its things on macOS. /usr/local is where software that is not Apple's and not
// Homebrew's belongs: it survives system updates, it is root's to write, and it is the same path on an
// Intel Mac and an Apple Silicon one — which /opt/homebrew is not.
const (
	defaultConfigFile = "/usr/local/etc/cmd-agent.conf"
	defaultSpoolDir   = "/usr/local/var/lib/cmd-agent/spool"
	defaultTokenFile  = "/usr/local/var/lib/cmd-agent/token"
)

// Its own key, the certificate the hub signed and the hub's CA (platform/protocols.md, «Взаимный TLS»).
// Next to the token on purpose: one directory to back up, one directory to wipe when a Mac leaves.
const (
	defaultCertFile     = "/usr/local/var/lib/cmd-agent/client.crt"
	defaultKeyFile      = "/usr/local/var/lib/cmd-agent/client.key"
	defaultCaFile       = "/usr/local/var/lib/cmd-agent/hub-ca.crt"
	defaultAgentURLFile = "/usr/local/var/lib/cmd-agent/hub-mtls-url"
	defaultHubFile      = "/usr/local/var/lib/cmd-agent/hub"
)

// The last snapshot the hub was actually told about: what the next one is compared against (events.go).
const defaultLastSnapshotFile = "/usr/local/var/lib/cmd-agent/last-snapshot.json"

// The collector's own files. A Mac cannot read a Windows machine over WinRM (machine_darwin.go), but the
// settings file is the same on every platform, so the paths exist here too.
const (
	defaultTargetsFile         = "/usr/local/etc/cmd-agent/targets.conf"
	defaultCollectPasswordFile = "/usr/local/etc/cmd-agent/collect-password"
)
