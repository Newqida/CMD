package main

import "testing"

const dmiSlots = `# dmidecode 3.4
Getting SMBIOS data from sysfs.
SMBIOS 2.6 present.

Handle 0x0900, DMI type 9, 17 bytes
System Slot Information
	Designation: PCI1
	Type: x8 PCI Express 2 x8
	Current Usage: In Use
	Length: Long
	ID: 1
	Bus Address: 0000:03:00.0

Handle 0x0901, DMI type 9, 17 bytes
System Slot Information
	Designation: PCIe Slot 2
	Type: x8 PCI Express 2 x8
	Current Usage: Available
	Length: Short
	Bus Address: ffff:ff:1f.7

Handle 0x0902, DMI type 9, 17 bytes
System Slot Information
	Designation: Riser
	Type: Other
	Current Usage: Unknown
`

func TestParseSlots(t *testing.T) {
	got := parseSlots(dmiSlots)
	if len(got) != 2 {
		t.Fatalf("got %d slots: %+v", len(got), got)
	}
	if got[0].Number != 1 || !got[0].InUse || got[0].Bus != "0000:03:00.0" || got[0].Length != "Long" {
		t.Fatalf("slot 1: %+v", got[0])
	}
	if got[1].Number != 2 || got[1].InUse || got[1].Bus != "" {
		t.Fatalf("slot 2: %+v", got[1])
	}
}

func TestPciName(t *testing.T) {
	ids := "# comment\n1000  Broadcom / LSI\n\t0072  SAS2008 PCI-Express Fusion-MPT SAS-2 [Falcon]\n\t\t1028 1f1c  6Gbps SAS HBA Adapter\n8086  Intel Corporation\n\t10fb  82599ES 10-Gigabit SFI/SFP+ Network Connection\n"
	if n := pciName(ids, "0x8086", "0x10fb"); n != "Intel 82599ES 10-Gigabit SFI/SFP+ Network Connection" {
		t.Fatalf("got %q", n)
	}
	if n := pciName(ids, "0x1000", "0x0072"); n != "Broadcom / LSI SAS2008 PCI-Express Fusion-MPT SAS-2 [Falcon]" {
		t.Fatalf("got %q", n)
	}
	if n := pciName(ids, "0x1000", "0x9999"); n != "Broadcom / LSI" {
		t.Fatalf("got %q", n)
	}
	if cardClass("0x010700") != "sas" || cardClass("0x020000") != "ethernet" {
		t.Fatal("classes")
	}
}
