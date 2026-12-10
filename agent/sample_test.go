package main

import (
	"encoding/asn1"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A sample is meant to be sent to somebody, so the tests that matter most are about what must NOT be in it:
// serials, addresses, names, the account. Keys and structure must survive all of it — a masked file nobody
// can read a model out of would be useless.

func TestMaskKeepsTheShapeAndNothingElse(t *testing.T) {
	got := mask("CZJ1234567")
	if strings.Contains(got, "CZJ") {
		t.Fatalf("the value leaked through the mask: %q", got)
	}
	if !strings.Contains(got, "10") {
		t.Errorf("the mask should say how long the value was, got %q", got)
	}
	if mask("") != "" {
		t.Error("an empty value stays empty — there is nothing to hide")
	}
}

func TestTextSourceKeepsModelAndHidesIdentity(t *testing.T) {
	text := strings.Join([]string{
		"Manufacturer: Dell Inc.",
		"Product Name: PowerEdge R630",
		"Serial Number: CZJ1234567",
		"UUID: 4c4c4544-0043-4a10-8057-b4c04f335132",
		"Asset Tag: finance-07",
		"the BMC answers at 10.20.30.40",
	}, "\n")
	got := redactText(text)

	for _, keep := range []string{"Dell Inc.", "PowerEdge R630", "Serial Number:", "UUID:"} {
		if !strings.Contains(got, keep) {
			t.Errorf("%q must survive — it is what makes the sample useful", keep)
		}
	}
	for _, gone := range []string{"CZJ1234567", "4c4c4544", "finance-07", "10.20.30.40"} {
		if strings.Contains(got, gone) {
			t.Errorf("%q must not be in a sample", gone)
		}
	}
}

func TestJSONSourceIsMaskedAtEveryDepth(t *testing.T) {
	body := []byte(`{
	  "Manufacturer": "HPE",
	  "Model": "ProLiant DL380 Gen10",
	  "SerialNumber": "MXQ91206YT",
	  "UUID": "31363138-3537-584d-5139-313230365954",
	  "MemorySummary": { "TotalSystemMemoryGiB": 384 },
	  "EthernetInterfaces": [ { "MACAddress": "ac:16:2d:8b:11:02", "SpeedMbps": 10000 } ],
	  "Oem": { "Hpe": { "ServerSignature": 123, "HostName": "esx-07.example.com" } }
	}`)
	got := string(redactJSON(body))

	for _, keep := range []string{"ProLiant DL380 Gen10", "HPE", "SerialNumber", "MemorySummary", "384", "10000"} {
		if !strings.Contains(got, keep) {
			t.Errorf("%q must survive masking", keep)
		}
	}
	for _, gone := range []string{"MXQ91206YT", "31363138", "ac:16:2d", "esx-07.example.com"} {
		if strings.Contains(got, gone) {
			t.Errorf("%q must not be in a sample", gone)
		}
	}
	var parsed map[string]any
	if err := json.Unmarshal(redactJSON(body), &parsed); err != nil {
		t.Fatalf("a masked answer must still be JSON: %v", err)
	}
}

func TestWalkValuesAreMaskedByOid(t *testing.T) {
	got := redactValues([]NamedValue{
		{OID: "1.3.6.1.2.1.1.1.0", Value: "APC Web/SNMP Management Card at 10.0.0.9"},
		{OID: "1.3.6.1.2.1.1.5.0", Value: "pdu-rack-3"},
		{OID: "1.3.6.1.2.1.47.1.1.1.1.11.1", Value: "5A1719T12345"},
		{OID: "1.3.6.1.4.1.318.1.1.12.2.3.1.1.2.1", Value: "137"},
	})
	if !strings.Contains(got[0].Value, "APC Web/SNMP") {
		t.Error("what the box says it is must survive")
	}
	if strings.Contains(got[0].Value, "10.0.0.9") {
		t.Error("an address inside a banner must be masked too")
	}
	if strings.Contains(got[1].Value, "pdu-rack-3") {
		t.Error("sysName is a name somebody chose — not for a sample")
	}
	if strings.Contains(got[2].Value, "5A1719T12345") {
		t.Error("a serial from the entity table must be masked")
	}
	if got[3].Value != "137" {
		t.Errorf("a reading from the vendor tree is the whole point: %q", got[3].Value)
	}
}

func TestVendorTreeFromSysObjectID(t *testing.T) {
	oid, err := vendorTree("1.3.6.1.4.1.318.1.3.27")
	if err != nil {
		t.Fatalf("an APC card names its own tree: %v", err)
	}
	if oidString(oid) != "1.3.6.1.4.1.318" {
		t.Errorf("one level under enterprises, got %s", oidString(oid))
	}
	if _, err := vendorTree("1.3.6.1.2.1.1.2.0"); err == nil {
		t.Error("something that is not under enterprises has no vendor tree")
	}
}

func TestWalkReadsOidAndValue(t *testing.T) {
	packet := getResponse(t, []int{1, 3, 6, 1, 2, 1, 1, 5, 0}, []byte("sw-01"))
	got, err := snmpNamedValue(packet)
	if err != nil {
		t.Fatalf("a GetNextResponse must be readable: %v", err)
	}
	if got.OID != "1.3.6.1.2.1.1.5.0" {
		t.Errorf("the OID that answered is half the answer, got %q", got.OID)
	}
	if got.Value != "sw-01" {
		t.Errorf("value: got %q", got.Value)
	}
}

func TestWalkRendersTheTypesAGetNeverSees(t *testing.T) {
	counter := asn1.RawValue{Class: asn1.ClassApplication, Tag: 1, Bytes: []byte{0x00, 0x01, 0x86, 0xa0}}
	if got := walkText(counter); got != "100000" {
		t.Errorf("a counter must be readable, got %q", got)
	}
	address := asn1.RawValue{Class: asn1.ClassApplication, Tag: 0, Bytes: []byte{10, 0, 0, 9}}
	if got := walkText(address); got != "10.0.0.9" {
		t.Errorf("an IpAddress must be readable (it is masked later), got %q", got)
	}
	end := asn1.RawValue{Class: asn1.ClassContextSpecific, Tag: 2}
	if got := walkText(end); got != "<endOfMibView>" {
		t.Errorf("the end of the tree must say so, got %q", got)
	}
}

func TestOneTargetAtATime(t *testing.T) {
	local, err := sampleTarget(nil)
	if err != nil || local.host != "" {
		t.Fatalf("no target means this machine, got %+v (%v)", local, err)
	}
	bmc, err := sampleTarget([]string{"redfish://10.0.0.9", "root"})
	if err != nil {
		t.Fatalf("a BMC line must parse: %v", err)
	}
	if bmc.scheme != schemeRedfish || bmc.host != "10.0.0.9" || bmc.who != "root" {
		t.Errorf("parsed wrongly: %+v", bmc)
	}
	if _, err := sampleTarget([]string{"snmp://10.0.0.2", "public", "snmp://10.0.0.3"}); err == nil {
		t.Error("two targets in one sample must be refused — a file describes one device")
	}
}

func TestSampleFileIsNeverOverwritten(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "sample.json")
	sample := Sample{Sample: sampleFormat, Kind: "local", Sources: []SampleSource{okSource("x")}}
	if err := writeSample(path, sample); err != nil {
		t.Fatalf("the first write must work: %v", err)
	}
	if err := writeSample(path, sample); err == nil {
		t.Error("a sample of one device must never quietly replace another")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if mode := info.Mode().Perm(); mode != 0o600 {
		t.Errorf("a sample is its owner's business: mode %o", mode)
	}
}

func TestEverySourceIsListedEvenWhenItSaidNothing(t *testing.T) {
	// the rule that keeps a sample honest: an absent source must not read as "the device does not have it"
	for _, s := range []SampleSource{missingSource("dmidecode", "not installed"), emptySource("/sys/x")} {
		if s.Status == "ok" {
			t.Errorf("%s should not look like an answer", s.Name)
		}
		if s.Name == "" {
			t.Error("a source without a name tells a reader nothing")
		}
	}
	if missingSource("dmidecode", "not installed").Note == "" {
		t.Error("a missing source must say why")
	}
}

// A walk against a box that answers: a UDP responder with a small table, so the part that cannot be tested
// by building one packet — that the walk goes in order, stays inside the subtree and knows when to stop —
// is tested against a real exchange rather than against hope.
func TestWalkStopsAtTheEndOfTheSubtree(t *testing.T) {
	table := []struct {
		oid   []int
		value string
	}{
		{[]int{1, 3, 6, 1, 2, 1, 1, 1, 0}, "ProCurve J4900B Switch 2626"},
		{[]int{1, 3, 6, 1, 2, 1, 1, 3, 0}, "uptime"},
		{[]int{1, 3, 6, 1, 2, 1, 1, 5, 0}, "sw-rack-1"},
		{[]int{1, 3, 6, 1, 2, 1, 2, 1, 0}, "26"}, // the next subtree: the walk must not take this one
	}

	conn, err := net.ListenUDP("udp", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Skipf("no UDP on this machine: %v", err)
	}
	defer conn.Close()

	done := make(chan struct{})
	go func() {
		defer close(done)
		buf := make([]byte, 4096)
		for {
			n, from, err := conn.ReadFrom(buf)
			if err != nil {
				return
			}
			asked, err := askedOID(buf[:n])
			if err != nil {
				return
			}
			// GETNEXT: the first entry strictly after what was asked for
			var answer []byte
			for _, row := range table {
				if oidString(row.oid) > asked {
					answer = getResponse(t, row.oid, []byte(row.value))
					break
				}
			}
			if answer == nil {
				answer = getResponse(t, []int{1, 3, 6, 1, 2, 1, 99}, []byte("")) // past the end
			}
			if _, err := conn.WriteTo(answer, from); err != nil {
				return
			}
		}
	}()

	got, err := snmpWalk(conn.LocalAddr().String(), "public", []int{1, 3, 6, 1, 2, 1, 1}, 50)
	if err != nil {
		t.Fatalf("the walk failed: %v", err)
	}
	if len(got) != 3 {
		t.Fatalf("the system group has three entries here, got %d: %+v", len(got), got)
	}
	if got[0].Value != "ProCurve J4900B Switch 2626" {
		t.Errorf("first value: %q", got[0].Value)
	}
	if got[0].OID != "1.3.6.1.2.1.1.1.0" || got[2].OID != "1.3.6.1.2.1.1.5.0" {
		t.Errorf("a walk must come back in order: %s … %s", got[0].OID, got[2].OID)
	}
	for _, v := range got {
		if strings.HasPrefix(v.OID, "1.3.6.1.2.1.2") {
			t.Errorf("the walk left its subtree: %s", v.OID)
		}
	}
}

// askedOID reads the OID out of a GetNextRequest — the responder above needs to know what was asked.
func askedOID(packet []byte) (string, error) {
	var message asn1.RawValue
	if _, err := asn1.Unmarshal(packet, &message); err != nil {
		return "", err
	}
	rest := message.Bytes
	var skip asn1.RawValue
	var err error
	for i := 0; i < 2; i++ {
		if rest, err = asn1.Unmarshal(rest, &skip); err != nil {
			return "", err
		}
	}
	var pdu asn1.RawValue
	if _, err = asn1.Unmarshal(rest, &pdu); err != nil {
		return "", err
	}
	body := pdu.Bytes
	for i := 0; i < 3; i++ {
		if body, err = asn1.Unmarshal(body, &skip); err != nil {
			return "", err
		}
	}
	var list asn1.RawValue
	if _, err = asn1.Unmarshal(body, &list); err != nil {
		return "", err
	}
	var vb asn1.RawValue
	if _, err = asn1.Unmarshal(list.Bytes, &vb); err != nil {
		return "", err
	}
	var oid asn1.ObjectIdentifier
	if _, err = asn1.Unmarshal(vb.Bytes, &oid); err != nil {
		return "", err
	}
	return oid.String(), nil
}

// getResponse builds a GetResponse with one varbind, the way a box would answer.
func getResponse(t *testing.T, oid []int, value []byte) []byte {
	t.Helper()
	name, err := asn1.Marshal(asn1.ObjectIdentifier(oid))
	if err != nil {
		t.Fatal(err)
	}
	octet, err := asn1.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	varbind := seq(0x30, append(name, octet...))

	version, _ := asn1.Marshal(snmpVersion)
	community, _ := asn1.Marshal([]byte("public"))
	id, _ := asn1.Marshal(42)
	zero, _ := asn1.Marshal(0)

	pdu := append([]byte{}, id...)
	pdu = append(pdu, zero...)
	pdu = append(pdu, zero...)
	pdu = append(pdu, seq(0x30, varbind)...)

	body := append([]byte{}, version...)
	body = append(body, community...)
	body = append(body, seq(0xa2, pdu)...) // GetResponse
	return seq(0x30, body)
}
