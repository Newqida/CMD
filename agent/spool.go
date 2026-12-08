package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"time"
)

// The spool is the agent's memory of what it could not send. Snapshots are small, so the limit is a count
// rather than a size: when it is reached the oldest goes, because recent facts matter more. Metrics will get
// their own queue, which is what remote-write already does.
const spoolKeep = 48

func spoolAdd(dir string, body []byte) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	name := filepath.Join(dir, fmt.Sprintf("%d.json", time.Now().UnixNano()))
	if err := os.WriteFile(name, body, 0o600); err != nil {
		return err
	}
	trimSpool(dir)
	return nil
}

// flushSpool sends what is waiting, oldest first, and stops at the first failure so the order is kept.
func flushSpool(cfg *Config, token string) {
	for _, name := range spoolFiles(cfg.SpoolDir) {
		body, err := os.ReadFile(name)
		if err != nil {
			_ = os.Remove(name)
			continue
		}
		if err := send(cfg, token, body); err != nil {
			// refused for good: drop it and carry on. Unreachable: stop, so the order is kept.
			var refused *refusedError
			if !errors.As(err, &refused) {
				return
			}
		}
		_ = os.Remove(name)
	}
}

func spoolFiles(dir string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	names := []string{}
	for _, e := range entries {
		if !e.IsDir() && filepath.Ext(e.Name()) == ".json" {
			names = append(names, filepath.Join(dir, e.Name()))
		}
	}
	sort.Strings(names)
	return names
}

func trimSpool(dir string) {
	names := spoolFiles(dir)
	for i := 0; i < len(names)-spoolKeep; i++ {
		_ = os.Remove(names[i])
	}
}
