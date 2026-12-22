package main

import (
	"bufio"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// What a server is made of besides its disks and cards: processors, memory modules, power supplies. The firmware lists
// them (SMBIOS types 4, 17 and 39, `dmidecode`); a management controller tells the same over Redfish. An empty socket is
// not a part, and a field the maker left blank stays blank.

// Part is one replaceable piece of the machine.
type Part struct {
	Kind      string `json:"kind"` // cpu / ram / psu
	Slot      string `json:"slot"`
	Maker     string `json:"manufacturer,omitempty"`
	Model     string `json:"model,omitempty"`
	Serial    string `json:"serial,omitempty"`
	SizeBytes int64  `json:"sizeBytes,omitempty"`
}

const maxParts = 256

// firmware that was never filled in says so in words
var blankPart = regexp.MustCompile(`(?i)^(|0+|none|n/?a|unknown|empty|not (specified|available|provided)|no dimm|undefined|to be filled by o\.?e\.?m\.?|default string|(serial|asset|part) ?(no\.?|num(ber)?|tag).*|.*_(serialnum|partnum|manufacturer\d*)|(man|ser|partnum|modulepartnumber)\d*)$`)

func partText(v string) string {
	v = strings.Join(strings.Fields(v), " ")
	if blankPart.MatchString(v) {
		return ""
	}
	return v
}

var sizeOfModule = regexp.MustCompile(`^(\d+) (MB|MiB|GB|GiB|TB|TiB)$`)

func moduleBytes(v string) int64 {
	m := sizeOfModule.FindStringSubmatch(strings.TrimSpace(v))
	if m == nil {
		return 0
	}
	n, _ := strconv.ParseInt(m[1], 10, 64)
	return n << map[byte]uint{'M': 20, 'G': 30, 'T': 40}[m[2][0]]
}

// parseParts reads `dmidecode -t 4 -t 17 -t 39`.
func parseParts(out string) []Part {
	kinds := map[string]string{"Processor Information": "cpu", "Memory Device": "ram", "System Power Supply": "psu"}
	list := []Part{}
	kind, f := "", map[string]string{}
	done := func() {
		if p, ok := partOf(kind, f); ok && len(list) < maxParts {
			list = append(list, p)
		}
		kind, f = "", map[string]string{}
	}
	sc := bufio.NewScanner(strings.NewReader(out))
	for sc.Scan() {
		line := sc.Text()
		t := strings.TrimSpace(line)
		if strings.HasPrefix(line, "Handle ") {
			done()
			continue
		}
		if k, ok := kinds[t]; ok {
			kind = k
			continue
		}
		// one tab: a field; two: the rest of a list, which says nothing needed here
		if k, v, ok := strings.Cut(t, ":"); ok && kind != "" && !strings.HasPrefix(line, "\t\t") {
			f[k] = strings.TrimSpace(v)
		}
	}
	done()
	return list
}

func partOf(kind string, f map[string]string) (Part, bool) {
	p := Part{Kind: kind, Maker: partText(f["Manufacturer"]), Serial: partText(f["Serial Number"])}
	switch kind {
	case "cpu":
		p.Slot, p.Model = partText(f["Socket Designation"]), partText(f["Version"])
		return p, !strings.Contains(f["Status"], "Unpopulated") && p.Model != ""
	case "ram":
		p.Slot, p.Model, p.SizeBytes = partText(f["Locator"]), partText(f["Part Number"]), moduleBytes(f["Size"])
		// "DIMM 1" of processor 1 and of processor 2 are two sockets
		if bank := partText(f["Bank Locator"]); bank != "" && !strings.HasPrefix(p.Slot, bank) && len(bank) < 24 {
			p.Slot = strings.TrimSpace(bank + " " + p.Slot)
		}
		var about []string
		for _, k := range []string{"Type", "Configured Memory Speed", "Configured Clock Speed"} {
			if v := partText(f[k]); v != "" && (k != "Configured Clock Speed" || len(about) < 2) {
				about = append(about, v)
			}
		}
		if len(about) > 0 {
			p.Model = strings.TrimSpace(strings.Join(about, " ") + " " + p.Model)
		}
		return p, p.SizeBytes > 0
	case "psu":
		if strings.Contains(f["Status"], "Not Present") {
			return p, false
		}
		p.Slot, p.Model = partText(f["Location"]), partText(f["Model Part Number"])
		name := partText(f["Name"])
		if p.Slot == "" {
			p.Slot, name = name, ""
		}
		watts := partText(f["Max Power Capacity"])
		p.Model = strings.TrimSpace(strings.Join(strings.Fields(name+" "+p.Model+" "+watts), " "))
		return p, p.Model != "" || p.Serial != ""
	}
	return p, false
}

// ── over Redfish ──

const partsEvery = 12 * time.Hour

type redfishPart struct {
	ID            string `json:"Id"`
	Name          string
	Socket        string
	SocketLocator string // an iLO 4
	DeviceLocator string
	Manufacturer  string
	Model         string
	PartNumber    string
	SerialNumber  string
	MemoryDevice  string `json:"MemoryDeviceType"`
	CapacityMiB   float64
	SizeMB        float64 // an iLO 4
	PowerCapacity float64 `json:"PowerCapacityWatts"`
	ProcessorType string
	Status        redfishStatus
}

func (x redfishPart) part(kind string) (Part, bool) {
	p := Part{Kind: kind, Maker: partText(x.Manufacturer), Model: partText(x.Model), Serial: partText(x.SerialNumber)}
	if x.Status.State == "Absent" {
		return p, false
	}
	first := func(list ...string) string {
		for _, v := range list {
			if v = partText(v); v != "" {
				return v
			}
		}
		return ""
	}
	switch kind {
	case "cpu":
		p.Slot = first(x.Socket, x.ID)
		return p, p.Model != "" && (x.ProcessorType == "" || x.ProcessorType == "CPU")
	case "ram":
		p.Slot, p.SizeBytes = first(x.DeviceLocator, x.SocketLocator, x.Name, x.ID), int64(max(x.CapacityMiB, x.SizeMB))<<20
		p.Model = strings.TrimSpace(partText(x.MemoryDevice) + " " + partText(x.PartNumber))
		return p, p.SizeBytes > 0
	case "psu":
		p.Slot = first(x.Name, x.ID)
		if x.PowerCapacity > 0 {
			p.Model = strings.TrimSpace(p.Model + " " + strconv.Itoa(int(x.PowerCapacity)) + " W")
		}
		return p, p.Model != "" || p.Serial != ""
	}
	return p, false
}

// parts asks for the processors and the memory, a page for each: twice a day, a controller is slow and they do not
// change while the server runs. The power supplies come with the page of the power, which is read anyway.
func (r *bmcReader) parts(system string, now time.Time) []Part {
	if r.partList != nil && now.Sub(r.partsAt) < partsEvery {
		return r.partList
	}
	list := []Part{}
	for _, of := range []struct{ kind, path string }{{"cpu", "/Processors"}, {"ram", "/Memory"}} {
		var all redfishCollection
		if _, err := r.get(strings.TrimSuffix(system, "/")+of.path, true, &all); err != nil {
			return r.partList // the controller fell silent: another time
		}
		for i, m := range all.Members {
			var x redfishPart
			if i >= 64 {
				break
			}
			if found, err := r.get(m.ID, true, &x); err != nil {
				return r.partList
			} else if p, ok := x.part(of.kind); found && ok {
				list = append(list, p)
			}
		}
	}
	r.partList, r.partsAt = list, now
	return list
}
