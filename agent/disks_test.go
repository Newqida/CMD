package main

import (
	"encoding/json"
	"testing"
)

const storcliSample = `{"Controllers":[{"Command Status":{"Controller":0,"Status":"Success"},"Response Data":{
"Drive /c0/e32/s2":[{"EID:Slt":"32:2","DID":2,"State":"Onln","DG":0,"Size":"278.875 GB","Intf":"SAS","Med":"HDD","Model":"ST300MM0006     "}],
"Drive /c0/e32/s2 - Detailed Information":{
 "Drive /c0/e32/s2 State":{"Media Error Count":3,"Drive Temperature":" 33C (91.40 F)","Predictive Failure Count":0,"S.M.A.R.T alert flagged by drive":"No"},
 "Drive /c0/e32/s2 Device attributes":{"SN":"S0K0AAAA        ","Model Number":"ST300MM0006     ","Raw size":"279.396 GB [0x22ecb25c Sectors]"}},
"Drive /c0/e32/s3":[{"EID:Slt":"32:3","DID":3,"State":"Failed","Size":"278.875 GB","Intf":"SATA","Med":"SSD","Model":"X"}],
"Drive /c0/e32/s3 - Detailed Information":{
 "Drive /c0/e32/s3 State":{"Drive Temperature":"N/A","S.M.A.R.T alert flagged by drive":"No"},
 "Drive /c0/e32/s3 Device attributes":{"SN":"S0K0BBBB"}}}}]}`

const ssacliSample = "\r\nSmart Array P440ar in Slot 0 (Embedded)\r\n   Bus Interface: PCI\r\n   Serial Number: PDNLH0BRH7V7GC\r\n\r\n   Array: A\r\n      Logical Drive: 1\r\n         Size: 279.4 GB\r\n\r\n" +
	"      physicaldrive 1I:1:1\r\n         Port: 1I\r\n         Box: 1\r\n         Bay: 1\r\n         Status: OK\r\n         Interface Type: SAS\r\n         Size: 300 GB\r\n         Rotational Speed: 10000\r\n         Serial Number: SN1\r\n         Model: HP      EG0300FBDSP\r\n         Current Temperature (C): 31\r\n         Maximum Temperature (C): 41\r\n\r\n" +
	"      physicaldrive 1I:1:2\r\n         Bay: 2\r\n         Status: Predictive Failure\r\n         Interface Type: Solid State SATA\r\n         Size: 480 GB\r\n         Serial Number: SN2\r\n         Usage remaining: 97.50%\r\n         Power On Hours: 1234\r\n"

func TestStorcliDisks(t *testing.T) {
	got := mergeReadingsBySerial(parseStorcli([]byte(storcliSample), map[int]string{0: "PERC H730 Mini"}))
	if len(got) != 2 {
		t.Fatalf("%d disks", len(got))
	}
	a, b := got[0], got[1]
	if a.Serial != "S0K0AAAA" || *a.Bay != 2 || a.Raid != "PERC H730 Mini" || *a.TempC != 33 || *a.Uncorrectable != 3 || a.Health != "ok" || a.Protocol != "SAS" || a.SizeBytes < 299e9 || a.SizeBytes > 301e9 {
		t.Errorf("first: %+v", a)
	}
	if b.Health != "fail" || b.TempC != nil || b.Media != "ssd" {
		t.Errorf("a disk the controller dropped: %+v", b)
	}
}

func TestSsacliDisks(t *testing.T) {
	got := parseSsacli(ssacliSample)
	if len(got) != 2 {
		t.Fatalf("%d disks", len(got))
	}
	a, b := got[0], got[1]
	if a.Serial != "SN1" || *a.Bay != 1 || a.Raid != "Smart Array P440ar" || *a.TempC != 31 || a.RPM != 10000 || a.SizeBytes != 300e9 || a.Model != "HP EG0300FBDSP" || a.Media != "hdd" {
		t.Errorf("first: %+v", a)
	}
	if b.Health != "fail" || *b.LifeLeft != 97.5 || *b.Hours != 1234 || b.Media != "ssd" || b.Protocol != "ATA" {
		t.Errorf("second: %+v", b)
	}
}

func TestSmartReadings(t *testing.T) {
	ata, ok := parseSmart([]byte(`{"device":{"protocol":"ATA"},"model_name":"KINGSTON","serial_number":"K1","rotation_rate":0,"smart_status":{"passed":true},"temperature":{"current":26},"power_on_time":{"hours":15674},
	"ata_smart_attributes":{"table":[{"id":5,"value":100,"raw":{"value":18}},{"id":187,"value":100,"raw":{"value":138}},{"id":198,"value":100,"raw":{"value":0}},{"id":231,"value":55,"raw":{"value":55}}]}}`))
	if !ok || *ata.Reallocated != 18 || *ata.Uncorrectable != 138 || *ata.LifeLeft != 55 || ata.Media != "ssd" || ata.Pending != nil {
		t.Errorf("ATA: %+v", ata)
	}
	sas, ok := parseSmart([]byte(`{"device":{"protocol":"SCSI"},"scsi_vendor":"SEAGATE","scsi_product":"ST300MM0006","serial_number":"S1","rotation_rate":10000,"smart_status":{"passed":false},"scsi_grown_defect_list":2,
	"scsi_error_counter_log":{"read":{"total_uncorrected_errors":1},"write":{"total_uncorrected_errors":4}}}`))
	if !ok || sas.Protocol != "SAS" || *sas.Reallocated != 2 || *sas.Uncorrectable != 5 || sas.Health != "fail" || sas.TempC != nil {
		t.Errorf("SAS: %+v", sas)
	}
	if _, ok := parseSmart([]byte(`{"smartctl":{"exit_status":2}}`)); ok {
		t.Error("no disk is no disk")
	}
}

func TestReadingsOfOneDiskMeet(t *testing.T) {
	two := 2
	got := mergeReadingsBySerial(
		[]DiskReading{{Name: "raid-megaraid-7", Serial: "S0K0 ABCD0000K1", Health: "ok", Hours: ptr(int64(5))}},
		[]DiskReading{{Name: "raid0-bay2", Serial: "S0K0ABCD", Health: "fail", Bay: &two, State: "Failed"}, {Name: "x", Serial: "Z"}})
	if len(got) != 2 || *got[0].Bay != 2 || got[0].Health != "fail" || *got[0].Hours != 5 || got[0].State != "Failed" {
		b, _ := json.Marshal(got)
		t.Errorf("%s", b)
	}
	list := withRaidDisks([]Disk{{Name: "sda", Serial: "S0K0ABCD0000K1"}}, got)
	if len(list) != 2 || *list[0].Bay != 2 {
		t.Errorf("snapshot: %+v", list)
	}
}
