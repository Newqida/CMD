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
		if p := sasPath(filepath.Join(dir, "device")); p != nil {
			e.Paths = []Path{*p}
		}
		if strings.Trim(e.ID, "0") == "" {
			e.ID = ""
		}
		if len(e.Bays) == 0 {
			continue
		}
		if i, twin := byKey[e.ID]; twin && e.ID != "" && len(out[i].Bays) == len(e.Bays) {
			out[i].Paths = append(out[i].Paths, e.Paths...)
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

var (
	sysSasPort  = "/sys/class/sas_port"
	pathPort    = regexp.MustCompile(`/host\d+/(port-\d+:\d+)/`)
	pathPhy     = regexp.MustCompile(`^phy-\d+:(\d+)$`)
	pciAddress  = regexp.MustCompile(`[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]`)
	lanesOfPort = 4 // an external SAS connector carries four lanes
)

// sasPath finds the connector a box is reached through: the wide port next to the card in the device's own path, and
// the lanes that port is made of. Lanes 0–3 are the first connector, 4–7 the second.
func sasPath(device string) *Path {
	real, err := filepath.EvalSymlinks(device)
	if err != nil {
		return nil
	}
	m := pathPort.FindStringSubmatch(real)
	bus := pciAddress.FindAllString(strings.Split(real, "/host")[0], -1)
	if m == nil || len(bus) == 0 {
		return nil
	}
	lanes, _ := os.ReadDir(filepath.Join(sysSasPort, m[1], "device"))
	first := -1
	for _, l := range lanes {
		if p := pathPhy.FindStringSubmatch(l.Name()); p != nil {
			if n, _ := strconv.Atoi(p[1]); first < 0 || n < first {
				first = n
			}
		}
	}
	if first < 0 {
		return nil
	}
	return &Path{Bus: bus[len(bus)-1], Port: first/lanesOfPort + 1}
}
