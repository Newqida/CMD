//go:build linux

package main

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

var sysEnclosure = "/sys/class/enclosure"

var trailingNumber = regexp.MustCompile(`(\d+)\D*$`)

// enclosures reads what the kernel's "ses" driver found. A shelf cabled twice shows up twice, each time with the
// disks reached over that path, so the two are put together by the shelf's identifier.
func enclosures() []Enclosure {
	boxes, _ := os.ReadDir(sysEnclosure)
	out := []Enclosure{}
	byKey := map[string]int{}
	for _, b := range boxes {
		dir := filepath.Join(sysEnclosure, b.Name())
		e := Enclosure{
			ID:     strings.TrimPrefix(strings.ToLower(readFile(filepath.Join(dir, "id"))), "0x"),
			Vendor: readFile(filepath.Join(dir, "device", "vendor")),
			Model:  readFile(filepath.Join(dir, "device", "model")),
			Bays:   baysOf(dir),
		}
		if strings.Trim(e.ID, "0") == "" {
			e.ID = ""
		}
		if len(e.Bays) == 0 {
			continue
		}
		if i, twin := byKey[e.ID]; twin && e.ID != "" && len(out[i].Bays) == len(e.Bays) {
			for n, bay := range e.Bays {
				out[i].Bays[n].Present = out[i].Bays[n].Present || bay.Present
				if out[i].Bays[n].Disk == "" {
					out[i].Bays[n].Disk = bay.Disk
				}
			}
			continue
		}
		byKey[e.ID] = len(out)
		out = append(out, e)
	}
	return out
}

func baysOf(dir string) []Bay {
	entries, _ := os.ReadDir(dir)
	type numbered struct {
		n   int
		bay Bay
	}
	list := []numbered{}
	for _, c := range entries {
		at := filepath.Join(dir, c.Name())
		if t := readFile(filepath.Join(at, "type")); t != "array device" && t != "device" {
			continue
		}
		// the name printed on the box when it gives one ("DriveBay7"); the slot is the box's own count, and some
		// boxes report it differently for an empty bay than for a full one
		n, err := strconv.Atoi(readFile(filepath.Join(at, "slot")))
		if m := trailingNumber.FindStringSubmatch(c.Name()); m != nil {
			n, err = strconv.Atoi(m[1])
		}
		if err != nil {
			continue
		}
		bay := Bay{}
		if disks, _ := os.ReadDir(filepath.Join(at, "device", "block")); len(disks) > 0 {
			bay.Disk = disks[0].Name()
		}
		status := strings.ToLower(readFile(filepath.Join(at, "status")))
		bay.Present = bay.Disk != "" || status == "ok" || status == "critical" || status == "non-critical" || status == "unrecoverable"
		list = append(list, numbered{n, bay})
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].n < list[j].n })
	out := make([]Bay, len(list))
	for i, x := range list {
		out[i] = x.bay
		out[i].At = i
	}
	return out
}
