package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var pciIDs = []string{"/usr/share/misc/pci.ids", "/usr/share/hwdata/pci.ids", "/usr/share/pci.ids"}

const sysPCI = "/sys/bus/pci/devices"

// slots reads the slot list from the firmware and the card in each from sysfs. Where the firmware cannot be asked — no
// dmidecode, or a container on the host it describes — the cards are still known, only not the number of the slot.
func slots() []Slot {
	var ids string
	for _, p := range pciIDs {
		if b, err := os.ReadFile(p); err == nil {
			ids = string(b)
			break
		}
	}
	var list []Slot
	if path, err := exec.LookPath("dmidecode"); err == nil {
		if out, err := exec.Command(path, "-t", "9").Output(); err == nil {
			list = parseSlots(string(out))
		}
	}
	if len(list) == 0 {
		return looseCards(ids)
	}
	for i := range list {
		s := &list[i]
		if !s.InUse || s.Bus == "" {
			continue
		}
		s.Card, s.Root = cardAt(s.Bus, ids), rootOf(s.Bus)
	}
	return list
}

// looseCards lists the cards that were put in: a device soldered to the board carries the name the board gives it
// ("Embedded NIC 1"), one of the chipset sits on the first bus, and what is left came in a slot.
func looseCards(ids string) []Slot {
	devices, _ := os.ReadDir(sysPCI)
	list := []Slot{}
	for _, d := range devices {
		bus := d.Name()
		dir := filepath.Join(sysPCI, bus)
		if !strings.HasSuffix(bus, ".0") || strings.HasPrefix(bus, "0000:00:") || readFile(filepath.Join(dir, "label")) != "" {
			continue
		}
		switch cardClass(readFile(filepath.Join(dir, "class"))) {
		case "other", "nvme": // bridges and the like; an NVMe disk stands in a bay as a rule
			continue
		}
		list = append(list, Slot{InUse: true, Bus: bus, Root: rootOf(bus), Card: cardAt(bus, ids)})
	}
	if len(list) > 16 || virtKind() != "" && !isContainer(virtKind()) {
		return nil // what a virtual machine is given is no card
	}
	return list
}

func rootOf(bus string) string {
	real, err := filepath.EvalSymlinks(filepath.Join(sysPCI, bus))
	if err != nil {
		return ""
	}
	if all := pciAddress.FindAllString(real, -1); len(all) > 1 {
		return all[0]
	}
	return ""
}

// sasPorts are the external connectors of a SAS card, four lanes each. A card says how many it has in its name, 9300-8e:
// eight lanes outside. One with a cable in it that is alive is up.
func sasPorts(dev, name string) []CardPort {
	m := externalLanes.FindStringSubmatch(name)
	if m == nil {
		return nil
	}
	lanes, _ := strconv.Atoi(m[1])
	out := []CardPort{}
	for i := 0; i < lanes/lanesOfPort && i < 4; i++ {
		out = append(out, CardPort{Name: "sas:" + strconv.Itoa(i+1)})
	}
	links, _ := filepath.Glob(filepath.Join(dev, "host*", "phy-*", "sas_phy", "phy-*", "negotiated_linkrate"))
	for _, l := range links {
		p := pathPhy.FindStringSubmatch(filepath.Base(filepath.Dir(l)))
		if p == nil || !strings.Contains(readFile(l), "Gbit") {
			continue
		}
		if n, _ := strconv.Atoi(p[1]); n/lanesOfPort < len(out) {
			out[n/lanesOfPort].Up = true
		}
	}
	return out
}

var externalLanes = regexp.MustCompile(`-(\d+)e\b`)

// cardAt describes the device at a PCI address: a card with several functions (a two-port NIC) answers on .0 and .1.
func cardAt(bus, ids string) *Card {
	dev := filepath.Join(sysPCI, bus)
	if _, err := os.Stat(dev); err != nil {
		return nil
	}
	c := &Card{Class: cardClass(readFile(filepath.Join(dev, "class")))}
	c.Name = pciName(ids, readFile(filepath.Join(dev, "vendor")), readFile(filepath.Join(dev, "device")))
	// the driver of a SAS card knows what is printed on it: SAS9300-8e instead of the name of its chip
	if boards, _ := filepath.Glob(filepath.Join(dev, "host*", "scsi_host", "host*", "board_name")); len(boards) > 0 {
		if b := readFile(boards[0]); b != "" {
			c.Name = strings.TrimSpace(strings.Fields(c.Name + " ")[0] + " " + b)
			c.Ports = sasPorts(dev, b)
		}
	}
	if c.Name == "" {
		c.Name = strings.ToUpper(c.Class)
	}
	// every function of the same card: 0000:03:00.0, 0000:03:00.1 …
	base := strings.TrimSuffix(bus, filepath.Ext(bus))
	funcs, _ := filepath.Glob(filepath.Join(sysPCI, base+".*"))
	for _, f := range funcs {
		nets, _ := os.ReadDir(filepath.Join(f, "net"))
		for _, n := range nets {
			state := readFile(filepath.Join(f, "net", n.Name(), "operstate"))
			c.Ports = append(c.Ports, CardPort{Name: n.Name(), Up: state == "up"})
		}
	}
	if len(c.Ports) > 8 {
		c.Ports = c.Ports[:8]
	}
	return c
}
