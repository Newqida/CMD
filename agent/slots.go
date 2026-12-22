package main

import (
	"bufio"
	"regexp"
	"strconv"
	"strings"
)

// The machine's expansion slots, as its firmware lists them (SMBIOS type 9, `dmidecode -t 9`), and the card in each
// one that is in use: what the drawing of the back panel shows in place of an empty bracket.

// Slot is one expansion slot.
type Slot struct {
	// the number the panel prints next to it ("PCIe Slot 2" → 2); 0 when the firmware's name has none
	Number int    `json:"number"`
	Name   string `json:"name"`
	// "x8 PCI Express 2 x8" — the electrical kind, as the firmware words it
	Type   string `json:"type,omitempty"`
	InUse  bool   `json:"inUse"`
	Length string `json:"length,omitempty"` // Long / Short
	// the PCI address of the card in it, 0000:03:00.0
	Bus string `json:"bus,omitempty"`
	// the bridge it hangs on, 0000:00:09.0: tells the slot apart where the firmware cannot be asked
	Root string `json:"root,omitempty"`
	Card *Card  `json:"card,omitempty"`
}

// Card is what sits in a slot.
type Card struct {
	Name  string     `json:"name"`
	Class string     `json:"class,omitempty"` // ethernet / sas / raid / fc / nvme / gpu / other
	Ports []CardPort `json:"ports,omitempty"`
}

// CardPort is a network port of a card, by the name the system gives it.
type CardPort struct {
	Name string `json:"name"`
	Up   bool   `json:"up"`
}

var slotNumber = regexp.MustCompile(`(\d+)\s*$`)

// parseSlots reads `dmidecode -t 9`.
func parseSlots(out string) []Slot {
	var list []Slot
	var cur *Slot
	sc := bufio.NewScanner(strings.NewReader(out))
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, "Handle ") {
			if cur != nil {
				list = append(list, *cur)
			}
			cur = nil
			continue
		}
		t := strings.TrimSpace(line)
		if t == "System Slot Information" {
			cur = &Slot{}
			continue
		}
		if cur == nil {
			continue
		}
		k, v, ok := strings.Cut(t, ":")
		if !ok {
			continue
		}
		v = strings.TrimSpace(v)
		switch k {
		case "Designation":
			cur.Name = v
			if m := slotNumber.FindStringSubmatch(v); m != nil {
				cur.Number, _ = strconv.Atoi(m[1])
			}
		case "Type":
			cur.Type = v
		case "Current Usage":
			cur.InUse = v == "In Use"
		case "Length":
			cur.Length = v
		case "Bus Address":
			if v != "" && !strings.HasPrefix(v, "ffff") {
				cur.Bus = strings.ToLower(v)
			}
		}
	}
	if cur != nil {
		list = append(list, *cur)
	}
	// slots that are not PCI at all (a riser's own entry, "Other") say nothing about the back panel
	out2 := list[:0]
	for _, s := range list {
		if s.Name != "" && (s.Type == "" || strings.Contains(strings.ToLower(s.Type), "pci")) {
			out2 = append(out2, s)
		}
	}
	if len(out2) > 32 {
		out2 = out2[:32]
	}
	return out2
}

// cardClass turns a PCI class code (0x020000) into the kind the drawing cares about.
func cardClass(code string) string {
	c := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(code)), "0x")
	if len(c) < 4 {
		return "other"
	}
	switch c[:4] {
	case "0200":
		return "ethernet"
	case "0107":
		return "sas"
	case "0104":
		return "raid"
	case "0c04":
		return "fc"
	case "0108":
		return "nvme"
	case "0300", "0302", "0380":
		return "gpu"
	}
	return "other"
}

// pciName looks a vendor and a device up in a pci.ids file: "Broadcom / LSI SAS2008 PCI-Express Fusion-MPT SAS-2".
func pciName(ids string, vendor, device string) string {
	vendor = strings.TrimPrefix(strings.ToLower(vendor), "0x")
	device = strings.TrimPrefix(strings.ToLower(device), "0x")
	sc := bufio.NewScanner(strings.NewReader(ids))
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	vname := ""
	for sc.Scan() {
		line := sc.Text()
		if line == "" || line[0] == '#' {
			continue
		}
		if line[0] != '\t' {
			if vname != "" {
				break // past our vendor: the device is not listed
			}
			if strings.HasPrefix(line, vendor+"  ") {
				vname = strings.TrimSpace(line[len(vendor):])
			}
			continue
		}
		if vname != "" && !strings.HasPrefix(line, "\t\t") && strings.HasPrefix(line[1:], device+"  ") {
			return shortVendor(vname) + " " + strings.TrimSpace(line[1+len(device):])
		}
	}
	return shortVendor(vname)
}

// shortVendor drops the company form: "Intel Corporation" → "Intel"
func shortVendor(v string) string {
	for _, cut := range []string{" Corporation", " Corp.", " Inc.", " Ltd.", " Co.", ", Inc", " Technologies", " Semiconductor"} {
		v = strings.ReplaceAll(v, cut, "")
	}
	return strings.TrimSpace(strings.Trim(strings.TrimSpace(v), ","))
}
