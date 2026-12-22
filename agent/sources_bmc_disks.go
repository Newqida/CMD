package main

// The disks a management controller tells of over Redfish. It sits beside the RAID controller and is told by it, so
// here they are all, whatever the operating system is and with nothing installed on the server. An iDRAC 7 and newer,
// an XCC, a Supermicro keep them under Storage; an iLO 4 and 5 under SmartStorage, and a newer one under both.

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	bmcDisksEvery = 5 * time.Minute // a request for each disk: not something to ask every round
	bmcDisksMax   = 128
)

type redfishLink struct {
	ID   string `json:"@odata.id"`
	Href string `json:"href"` // iLO 4
}

func (l redfishLink) path() string { return firstOf(l.ID, l.Href) }

type redfishDrive struct {
	ID               string `json:"Id"`
	Name             string
	Manufacturer     string
	Model            string
	SerialNumber     string
	MediaType        string
	Protocol         string
	CapacityBytes    int64
	RotationSpeed    *float64 `json:"RotationSpeedRPM"`
	LifeLeft         *float64 `json:"PredictedMediaLifeLeftPercent"`
	FailurePredict   bool     `json:"FailurePredicted"`
	Status           redfishStatus
	PhysicalLocation struct {
		PartLocation struct {
			LocationOrdinalValue *int
		}
	}
	// SmartStorage
	Location      any
	InterfaceType string
	CapacityMiB   int64
	RotationalRpm *float64 `json:"RotationalSpeedRpm"`
	TempC         *float64 `json:"CurrentTemperatureCelsius"`
	Hours         *int64   `json:"PowerOnHours"`
	Used          *float64 `json:"SSDEnduranceUtilizationPercentage"`
}

// Dell names a drive by where it is: Disk.Bay.2:Enclosure.Internal.0-1:RAID.Integrated.1-1
var dellBay = regexp.MustCompile(`^Disk\.Bay\.(\d+):Enclosure\.Internal`)

func (x redfishDrive) reading(controller string) (DiskReading, bool) {
	serial := strings.TrimSpace(x.SerialNumber)
	if serial == "" || x.Status.State == "Absent" {
		return DiskReading{}, false
	}
	d := DiskReading{
		Model: strings.TrimSpace(x.Model), Serial: serial, SizeBytes: x.CapacityBytes, Raid: controller,
		TempC: x.TempC, Hours: x.Hours, State: x.Status.State,
	}
	if d.SizeBytes == 0 {
		d.SizeBytes = x.CapacityMiB << 20
	}
	if d.Hours != nil && *d.Hours <= 0 {
		d.Hours = nil
	}
	if d.TempC != nil && *d.TempC <= 0 {
		d.TempC = nil
	}
	switch strings.ToUpper(x.MediaType) {
	case "HDD":
		d.Media = "hdd"
	case "SSD":
		d.Media = "ssd"
	}
	switch strings.ToUpper(firstOf(x.Protocol, x.InterfaceType)) {
	case "SAS":
		d.Protocol = "SAS"
	case "SATA":
		d.Protocol = "ATA"
	case "NVME", "PCIE":
		d.Protocol, d.Media = "NVMe", "nvme"
	}
	for _, rpm := range []*float64{x.RotationSpeed, x.RotationalRpm} {
		if rpm != nil && *rpm > 0 {
			d.RPM = int(*rpm)
		}
	}
	if d.Media != "hdd" {
		switch {
		case x.LifeLeft != nil && *x.LifeLeft >= 0 && *x.LifeLeft <= 100:
			d.LifeLeft = x.LifeLeft
		case x.Used != nil && *x.Used >= 0 && *x.Used <= 100:
			d.LifeLeft = ptr(100 - *x.Used)
		}
	}
	switch {
	case x.Status.Health == "Critical" || x.FailurePredict:
		d.Health = "fail"
	case x.Status.Health == "Warning":
		d.Health = "warn"
	case x.Status.Health == "OK":
		d.Health = "ok"
	}
	if m := dellBay.FindStringSubmatch(x.ID); m != nil {
		if n, err := strconv.Atoi(m[1]); err == nil {
			d.Bay = &n
		}
	} else if at, ok := x.Location.(string); ok {
		// an iLO: "1I:1:3", controller port, box, bay
		if p := strings.Split(at, ":"); len(p) == 3 && !strings.HasSuffix(p[0], "E") {
			if n, err := strconv.Atoi(p[2]); err == nil {
				d.Bay = &n
			}
		}
	} else if n := x.PhysicalLocation.PartLocation.LocationOrdinalValue; n != nil && *n >= 0 {
		d.Bay = n
	}
	d.Name = "bmc-" + strings.ToLower(regexp.MustCompile(`[^A-Za-z0-9]+`).ReplaceAllString(serial, ""))
	return d, true
}

// disks is best effort: a controller that keeps none of this, or keeps it shut while the server is off, is still read
// for its sensors.
func (r *bmcReader) disks(system string, now time.Time) []DiskReading {
	if !r.disksAt.IsZero() && now.Sub(r.disksAt) < bmcDisksEvery {
		return r.drives
	}
	r.disksAt = now
	list := append(r.storageDrives(system+"/Storage"), r.smartStorageDrives(system+"/SmartStorage/ArrayControllers")...)
	if len(list) > 0 || len(r.drives) == 0 {
		r.drives = mergeReadingsBySerial(list)
	}
	return r.drives
}

func (r *bmcReader) storageDrives(path string) []DiskReading {
	var all redfishCollection
	if found, err := r.get(path, true, &all); err != nil || !found {
		return nil
	}
	out := []DiskReading{}
	for _, m := range all.Members {
		var s struct {
			Name               string
			StorageControllers []struct{ Name, Model string }
			Drives             []redfishLink
		}
		if found, err := r.get(m.ID, true, &s); err != nil || !found {
			continue
		}
		name := s.Name
		if len(s.StorageControllers) > 0 {
			name = firstOf(s.StorageControllers[0].Model, s.StorageControllers[0].Name, name)
		}
		for _, l := range s.Drives {
			if len(out) >= bmcDisksMax {
				return out
			}
			out = r.drive(out, l.path(), name)
		}
	}
	return out
}

func (r *bmcReader) smartStorageDrives(path string) []DiskReading {
	var all struct {
		Members []redfishLink
		Links   struct{ Member []redfishLink } `json:"links"` // iLO 4
	}
	if found, err := r.get(path, true, &all); err != nil || !found {
		return nil
	}
	members := all.Members
	if len(members) == 0 {
		members = all.Links.Member
	}
	out := []DiskReading{}
	for _, m := range members {
		if m.path() == "" {
			continue
		}
		// "Links" and "links" are one field to the decoder, which is how iLO 5 and iLO 4 spell it
		var c struct {
			Model string
			Links struct{ PhysicalDrives redfishLink }
		}
		if found, err := r.get(m.path(), true, &c); err != nil || !found {
			continue
		}
		var drives struct {
			Members []redfishLink
			Links   struct{ Member []redfishLink }
		}
		if found, err := r.get(firstOf(c.Links.PhysicalDrives.path(), strings.TrimSuffix(m.path(), "/")+"/DiskDrives"), true, &drives); err != nil || !found {
			continue
		}
		list := drives.Members
		if len(list) == 0 {
			list = drives.Links.Member
		}
		for _, l := range list {
			if len(out) >= bmcDisksMax {
				return out
			}
			out = r.drive(out, l.path(), firstOf(c.Model, "Smart Array"))
		}
	}
	return out
}

func (r *bmcReader) drive(out []DiskReading, path, controller string) []DiskReading {
	var x redfishDrive
	if path == "" {
		return out
	}
	if found, err := r.get(path, true, &x); err != nil || !found {
		return out
	}
	if d, ok := x.reading(strings.TrimSpace(controller)); ok {
		out = append(out, d)
	}
	return out
}
