//go:build linux

package main

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var storcliPlaces = []string{"/opt/MegaRAID/perccli", "/opt/MegaRAID/perccli2", "/opt/MegaRAID/storcli", "/opt/MegaRAID/storcli2"}
var ssacliPlaces = []string{"/usr/sbin", "/opt/smartstorageadmin/ssacli/bin", "/opt/hp/hpssacli/bld"}

var sysSCSI = "/sys/class/scsi_generic"

// raidPorts lists the way to each Smart Array: the controller itself answers on a generic SCSI device of type 12.
func raidPorts() []string {
	entries, _ := os.ReadDir(sysSCSI)
	out := []string{}
	for _, e := range entries {
		dir := filepath.Join(sysSCSI, e.Name(), "device")
		vendor := readFile(filepath.Join(dir, "vendor"))
		if readFile(filepath.Join(dir, "type")) == "12" && (vendor == "HP" || vendor == "HPE") {
			out = append(out, "/dev/"+e.Name())
		}
	}
	return out
}

// raidName is what the controller calls its volumes: "PERC H730 Mini".
func raidName() string {
	entries, _ := os.ReadDir(sysBlock)
	for _, e := range entries {
		dir := filepath.Join(sysBlock, e.Name(), "device")
		model := readFile(filepath.Join(dir, "model"))
		for _, w := range []string{"PERC", "RAID", "MR9", "SMC"} {
			if strings.Contains(model, w) {
				return model
			}
		}
	}
	return "RAID"
}

// diskReadings: what stands behind a RAID controller, and the plain disks too when no smartctl_exporter tells of them.
func diskReadings() []DiskReading {
	smart := smartctlPath()
	out := raidReadings(smart)
	if smart == "" {
		return out
	}
	if c, err := net.DialTimeout("tcp", "127.0.0.1:9633", 2*time.Second); err == nil {
		c.Close()
		return out
	}
	plain := []DiskReading{}
	for _, dev := range smartScan(smart) {
		if behindRaid.MatchString(dev.Type) {
			continue
		}
		if d, ok := smartOne(smart, dev); ok {
			d.Name = strings.TrimPrefix(dev.Name, "/dev/")
			plain = append(plain, d)
		}
	}
	return mergeReadingsBySerial(plain, out)
}
