//go:build windows

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

var storcliPlaces = []string{
	filepath.Join(os.Getenv("ProgramFiles"), "Dell", "PERCCLI"), filepath.Join(os.Getenv("ProgramFiles"), "MegaRAID", "storcli"),
	filepath.Join(os.Getenv("ProgramFiles"), "Broadcom", "storcli"), `C:\Dell\PERCCLI`,
}
var ssacliPlaces = []string{
	filepath.Join(os.Getenv("ProgramFiles"), "Smart Storage Administrator", "ssacli", "bin"),
	filepath.Join(os.Getenv("ProgramFiles"), "Compaq", "Hpacucli", "Bin"), filepath.Join(os.Getenv("ProgramFiles"), "hp", "hpssacli", "bin"),
}

func raidPorts() []string { return nil } // smartctl does not reach through a controller on Windows
func raidName() string    { return "RAID" }

// Windows Server 2012 and newer watch their disks themselves: the storage module knows the health, the temperature,
// the hours, the wear and the errors of each, with nothing installed. A volume of a RAID controller is in the list as
// well and is left out: BusType RAID is not a disk.
const windowsDisks = `
$ErrorActionPreference = 'SilentlyContinue'
$out = @(Get-PhysicalDisk | Where-Object { [string]$_.BusType -ne 'RAID' } | ForEach-Object {
  $r = $_ | Get-StorageReliabilityCounter
  [pscustomobject]@{
    id = [string]$_.DeviceId; model = $_.FriendlyName; serial = $_.SerialNumber; size = [string]$_.Size
    media = [string]$_.MediaType; bus = [string]$_.BusType; health = [string]$_.HealthStatus; rpm = [string]$_.SpindleSpeed
    temp = $r.Temperature; hours = $r.PowerOnHours; wear = $r.Wear; bad = $r.ReadErrorsUncorrected; cycles = $r.LoadUnloadCycleCount
  }
})
[pscustomobject]@{ disks = $out } | ConvertTo-Json -Depth 4 -Compress
`

type windowsDisk struct {
	ID, Model, Serial, Size, Media, Bus, Health, RPM string
	Temp, Wear                                       *float64
	Hours, Bad, Cycles                               *int64
}

func parseWindowsDisks(raw []byte) []DiskReading {
	var a struct {
		Disks oneOrMany[windowsDisk] `json:"disks"`
	}
	if json.Unmarshal(raw, &a) != nil {
		return nil
	}
	out := []DiskReading{}
	for _, w := range a.Disks {
		d := DiskReading{
			Name: "PhysicalDrive" + w.ID, Model: strings.TrimSpace(w.Model), Serial: strings.TrimRight(strings.TrimSpace(w.Serial), "."),
			SizeBytes: parseSize(w.Size), Hours: w.Hours, Uncorrectable: w.Bad, LoadCycles: w.Cycles,
		}
		switch w.Media {
		case "HDD":
			d.Media = "hdd"
		case "SSD":
			d.Media = "ssd"
		}
		switch w.Bus {
		case "NVMe":
			d.Protocol, d.Media = "NVMe", "nvme"
		case "SATA", "ATA":
			d.Protocol = "ATA"
		case "SAS":
			d.Protocol = "SAS"
		}
		// an SSD answers 0, and a disk nobody asked 4294967295
		if n := parseSize(w.RPM); n > 0 && n < 100000 {
			d.RPM = int(n)
		}
		switch w.Health {
		case "Healthy":
			d.Health = "ok"
		case "Warning":
			d.Health = "warn"
		case "Unhealthy":
			d.Health = "fail"
		}
		if w.Temp != nil && *w.Temp > 0 {
			d.TempC = w.Temp
		}
		// Windows counts what is used up; it says 0 for a disk that does not tell, too, so only an SSD is believed
		if w.Wear != nil && (d.Media == "ssd" || d.Media == "nvme") && *w.Wear >= 0 && *w.Wear <= 100 {
			d.LifeLeft = ptr(100 - *w.Wear)
		}
		if d.Serial != "" {
			out = append(out, d)
		}
	}
	return out
}

func diskReadings() []DiskReading {
	raw, err := runPowerShell(nil, windowsDisks)
	if err != nil {
		fmt.Fprintf(os.Stderr, "cmd-agent: Windows did not list its disks (%v)\n", err)
	}
	plain := parseWindowsDisks(raw)
	// with smartmontools installed, the counters Windows does not give
	if smart := smartctlPath(); smart != "" {
		more := []DiskReading{}
		for _, dev := range smartScan(smart) {
			if d, ok := smartOne(smart, dev); ok {
				d.Name = strings.TrimPrefix(dev.Name, "/dev/")
				more = append(more, d)
			}
		}
		plain = mergeReadingsBySerial(plain, more)
	}
	return mergeReadingsBySerial(plain, raidReadings(""))
}
