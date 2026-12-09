//go:build windows

package main

import (
	"os"
	"path/filepath"
)

// Where the agent keeps its things on Windows: under ProgramData, which is where a service's own data
// belongs — not in the folder the binary sits in, and not in a user profile.
//
// These are variables, not constants, because the folder is read from the environment: a machine where
// ProgramData was moved is still a normal machine.
var (
	dataDir           = programData()
	defaultConfigFile = filepath.Join(dataDir, "cmd-agent.conf")
	defaultSpoolDir   = filepath.Join(dataDir, "spool")
	defaultTokenFile  = filepath.Join(dataDir, "token")
)

func programData() string {
	if v := os.Getenv("ProgramData"); v != "" {
		return filepath.Join(v, "cmd-agent")
	}
	return `C:\ProgramData\cmd-agent`
}

// The collector's own files: the machines to read, and the password of the account that may read them.
var (
	defaultTargetsFile         = filepath.Join(dataDir, "targets.conf")
	defaultCollectPasswordFile = filepath.Join(dataDir, "collect-password")
)
