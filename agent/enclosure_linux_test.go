//go:build linux

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func fakeBay(t *testing.T, box, name, slot, status, disk string) {
	t.Helper()
	dir := filepath.Join(sysEnclosure, box, name)
	if err := os.MkdirAll(filepath.Join(dir, "device", "block", disk), 0o755); err != nil {
		t.Fatal(err)
	}
	if disk == "" {
		_ = os.RemoveAll(filepath.Join(dir, "device"))
	}
	for f, v := range map[string]string{"type": "array device", "slot": slot, "status": status} {
		if err := os.WriteFile(filepath.Join(dir, f), []byte(v+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// As a PowerEdge R610 with an HPE D3710 shelf on two cables shows them: its own disks hidden behind the RAID
// controller, the shelf seen twice, and slots that disagree with the names of the bays.
func TestEnclosuresTellTheShelfFromTheServer(t *testing.T) {
	old := sysEnclosure
	sysEnclosure = t.TempDir()
	defer func() { sysEnclosure = old }()
	box := func(name, id, vendor, model string) {
		_ = os.MkdirAll(filepath.Join(sysEnclosure, name, "device"), 0o755)
		for f, v := range map[string]string{"id": id, "device/vendor": vendor, "device/model": model} {
			_ = os.WriteFile(filepath.Join(sysEnclosure, name, f), []byte(v+"\n"), 0o644)
		}
	}
	box("2:0:32:0", "0x0", "DP      ", "BACKPLANE       ")
	for i := 0; i < 6; i++ {
		status := "not installed"
		if i == 2 || i == 3 {
			status = "OK"
		}
		fakeBay(t, "2:0:32:0", fmt.Sprint(i), fmt.Sprint(i), status, "")
	}
	for _, path := range []string{"3:0:10:0", "3:0:1:0"} {
		box(path, "0x5001438000000080", "HPE", "D3710")
		for i := 1; i <= 25; i++ {
			name, slot, status, disk := fmt.Sprintf(`{"Name":"DriveBay%d"}`, i), fmt.Sprint(i-1), "not installed", ""
			if i == 1 || i == 11 {
				status = "OK"
				if path == "3:0:10:0" {
					slot, disk = fmt.Sprint(i), map[int]string{1: "sdb", 11: "sdj"}[i]
				}
			}
			fakeBay(t, path, name, slot, status, disk)
		}
	}
	got := enclosures()
	if len(got) != 2 {
		t.Fatalf("%d boxes: %+v", len(got), got)
	}
	own, shelf := got[0], got[1]
	if own.ID != "" || own.Model != "BACKPLANE" || len(own.Bays) != 6 || own.Bays[1].Present || !own.Bays[2].Present || own.Bays[2].Disk != "" {
		t.Errorf("the server's own: %+v", own)
	}
	if shelf.ID != "5001438000000080" || len(shelf.Bays) != 25 || shelf.Bays[0].Disk != "sdb" || shelf.Bays[10].Disk != "sdj" || shelf.Bays[11].Present {
		t.Errorf("the shelf: %+v", shelf)
	}
}
