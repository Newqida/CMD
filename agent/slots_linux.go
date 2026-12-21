package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

var pciIDs = []string{"/usr/share/misc/pci.ids", "/usr/share/hwdata/pci.ids", "/usr/share/pci.ids"}

// slots reads the slot list from the firmware and the card in each from sysfs. Without dmidecode (or root) there is
// no list, and nothing is drawn but the template's empty brackets.
func slots() []Slot {
	path, err := exec.LookPath("dmidecode")
	if err != nil {
		return nil
	}
	out, err := exec.Command(path, "-t", "9").Output()
	if err != nil {
		return nil
	}
	list := parseSlots(string(out))
	var ids string
	for _, p := range pciIDs {
		if b, err := os.ReadFile(p); err == nil {
			ids = string(b)
			break
		}
	}
	for i := range list {
		s := &list[i]
		if !s.InUse || s.Bus == "" {
			continue
		}
		s.Card = cardAt(s.Bus, ids)
	}
	return list
}

// cardAt describes the device at a PCI address: a card with several functions (a two-port NIC) answers on .0 and .1.
func cardAt(bus, ids string) *Card {
	dev := filepath.Join("/sys/bus/pci/devices", bus)
	if _, err := os.Stat(dev); err != nil {
		return nil
	}
	c := &Card{Class: cardClass(readFile(filepath.Join(dev, "class")))}
	c.Name = pciName(ids, readFile(filepath.Join(dev, "vendor")), readFile(filepath.Join(dev, "device")))
	if c.Name == "" {
		c.Name = strings.ToUpper(c.Class)
	}
	// every function of the same card: 0000:03:00.0, 0000:03:00.1 …
	base := strings.TrimSuffix(bus, filepath.Ext(bus))
	funcs, _ := filepath.Glob(filepath.Join("/sys/bus/pci/devices", base+".*"))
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
