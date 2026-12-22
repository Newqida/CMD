package main

// What a collector sees of the very host it runs on, when it runs in a container of it: the kernel is shared, and
// /sys tells a container the same idle time, temperatures and disk counters it tells the host. No API of Proxmox
// gives any of these. Only read, and only what the kernel shows to everybody.

// HostFigures are counters since the host started, and the temperatures of this moment.
type HostFigures struct {
	CPUs     []CPUIdle   `json:"cpus,omitempty"`
	Temps    []HostTemp  `json:"temps,omitempty"`
	Disks    []DiskIO    `json:"disks,omitempty"`
	Datasets []DatasetIO `json:"datasets,omitempty"`
}

// CPUIdle is how long one thread has had nothing to do.
type CPUIdle struct {
	CPU    int    `json:"cpu"`
	IdleUs uint64 `json:"idleUs"`
}

type HostTemp struct {
	Chip    string  `json:"chip"`   // where the sensor sits: platform_coretemp_0
	Name    string  `json:"name"`   // its driver: coretemp
	Sensor  string  `json:"sensor"` // temp2
	Label   string  `json:"label,omitempty"`
	Celsius float64 `json:"celsius"`
}

type DiskIO struct {
	Name       string `json:"name"`
	Reads      uint64 `json:"reads"`
	ReadBytes  uint64 `json:"readBytes"`
	Writes     uint64 `json:"writes"`
	WriteBytes uint64 `json:"writeBytes"`
	// what an ATA disk says about itself, where the controller passes it on
	SATA string `json:"sata,omitempty"` // "SATA 3.1"
	RPM  int    `json:"rpm,omitempty"`  // of a spinning disk
	Form string `json:"form,omitempty"` // "2.5 inches"
}

type DatasetIO struct {
	Pool       string `json:"pool"`
	Dataset    string `json:"dataset"`
	Reads      uint64 `json:"reads"`
	ReadBytes  uint64 `json:"readBytes"`
	Writes     uint64 `json:"writes"`
	WriteBytes uint64 `json:"writeBytes"`
}

// the highest bit set names the newest version the disk keeps to
var sataVersions = []string{"ATA8-AST", "SATA 1.0a", "SATA II Ext", "SATA 2.5", "SATA 2.6", "SATA 3.0", "SATA 3.1", "SATA 3.2", "SATA 3.3", "SATA 3.4", "SATA 3.5"}

// ataInformation reads the page in which a SAS controller passes on what a SATA disk says about itself (VPD 89h: the
// disk's 256 words of IDENTIFY DEVICE start at byte 60).
func ataInformation(page []byte, d *DiskIO) {
	const identify = 60
	if len(page) < identify+512 || page[1] != 0x89 {
		return
	}
	word := func(n int) int { return int(page[identify+2*n]) | int(page[identify+2*n+1])<<8 }
	if w := word(222); w != 0 && w != 0xffff && w>>12 == 1 {
		for bit := len(sataVersions) - 1; bit >= 0; bit-- {
			if w&(1<<bit) != 0 {
				d.SATA = sataVersions[bit]
				break
			}
		}
	}
	if w := word(217); w >= 0x401 && w < 0xffff {
		d.RPM = w
	}
	switch word(168) & 0x0f {
	case 2:
		d.Form = "3.5 inches"
	case 3:
		d.Form = "2.5 inches"
	case 4:
		d.Form = "1.8 inches"
	}
}
