package main

import (
	"encoding/json"
	"testing"
)

const dmiParts = `# dmidecode 3.4
Handle 0x0400, DMI type 4, 48 bytes
Processor Information
	Socket Designation: CPU1
	Manufacturer: Intel
	Flags:
		FPU (Floating-point unit on-chip)
	Version: Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz
	Status: Populated, Enabled

Handle 0x0401, DMI type 4, 48 bytes
Processor Information
	Socket Designation: CPU2
	Version: Not Specified
	Status: Unpopulated

Handle 0x1100, DMI type 17, 40 bytes
Memory Device
	Size: 32 GB
	Locator: A1
	Bank Locator: Not Specified
	Type: DDR4
	Manufacturer: 00CE00B300CE
	Serial Number: 171B4A2C
	Part Number: M393A4K40BB1-CRC    
	Configured Memory Speed: 2400 MT/s

Handle 0x1101, DMI type 17, 40 bytes
Memory Device
	Size: No Module Installed
	Locator: A2

Handle 0x2700, DMI type 39, 22 bytes
System Power Supply
	Name: PWR SPLY,750WP,RDNT,EMSN
	Location: PSU1 Slot
	Manufacturer: DELL
	Serial Number: CN1797238K0A1F
	Model Part Number: 0G24H2A01
	Max Power Capacity: 750 W
	Status: Present, OK

Handle 0x2701, DMI type 39, 22 bytes
System Power Supply
	Name: To Be Filled By O.E.M.
	Location: To Be Filled By O.E.M.
	Serial Number: To Be Filled By O.E.M.
	Max Power Capacity: Unknown
	Status: Not Present
`

func TestPartsOfTheFirmware(t *testing.T) {
	want := []Part{
		{Kind: "cpu", Slot: "CPU1", Maker: "Intel", Model: "Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz"},
		{Kind: "ram", Slot: "A1", Maker: "00CE00B300CE", Model: "DDR4 2400 MT/s M393A4K40BB1-CRC", Serial: "171B4A2C", SizeBytes: 32 << 30},
		{Kind: "psu", Slot: "PSU1 Slot", Maker: "DELL", Model: "PWR SPLY,750WP,RDNT,EMSN 0G24H2A01 750 W", Serial: "CN1797238K0A1F"},
	}
	got := parseParts(dmiParts)
	if len(got) != len(want) {
		t.Fatalf("%+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%+v\nwant %+v", got[i], want[i])
		}
	}
}

func TestPartsOfAController(t *testing.T) {
	for _, c := range []struct {
		kind, body string
		want       Part
		ok         bool
	}{
		{"cpu", `{"Id":"CPU.Socket.1","Socket":"CPU.Socket.1","Manufacturer":"Intel","Model":"Xeon","ProcessorType":"CPU"}`, Part{Kind: "cpu", Slot: "CPU.Socket.1", Maker: "Intel", Model: "Xeon"}, true},
		{"ram", `{"Id":"proc1dimm9","SocketLocator":"PROC 1 DIMM 9","SizeMB":8192,"PartNumber":"713979-B21 "}`, Part{Kind: "ram", Slot: "PROC 1 DIMM 9", Model: "713979-B21", SizeBytes: 8 << 30}, true},
		{"ram", `{"Id":"x","DeviceLocator":"DIMM A2","CapacityMiB":0,"Status":{"State":"Absent"}}`, Part{}, false},
		{"psu", `{"Name":"PS1 Status","Model":"PWR","SerialNumber":"S","PowerCapacityWatts":750}`, Part{Kind: "psu", Slot: "PS1 Status", Model: "PWR 750 W", Serial: "S"}, true},
	} {
		var x redfishPart
		if err := json.Unmarshal([]byte(c.body), &x); err != nil {
			t.Fatal(err)
		}
		if got, ok := x.part(c.kind); ok != c.ok || ok && got != c.want {
			t.Errorf("%s: %+v %v", c.body, got, ok)
		}
	}
}
