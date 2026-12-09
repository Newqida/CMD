package main

// Just enough SNMP to ask a box what it is: SNMPv2c GET of a handful of OIDs, written out by hand because
// the agent stays on the standard library — and because this is the one thing CMD needs from SNMP. No
// traps, no walks, no sets: a collector reports, it does not configure.
//
// A switch, a UPS and a PDU all answer the same four questions, and that is what makes one piece of code
// enough for the three of them.

import (
	"encoding/asn1"
	"errors"
	"fmt"
	"math/rand"
	"net"
	"strings"
	"time"
)

const (
	snmpPort    = "161"
	snmpTimeout = 4 * time.Second
	snmpVersion = 1 // SNMPv2c
)

// The system group every manageable box implements (RFC 1213).
var (
	oidSysDescr    = []int{1, 3, 6, 1, 2, 1, 1, 1, 0}
	oidSysObjectID = []int{1, 3, 6, 1, 2, 1, 1, 2, 0}
	oidSysName     = []int{1, 3, 6, 1, 2, 1, 1, 5, 0}
)

// snmpGet asks for several OIDs in one request and returns what came back, in the same order. A value that
// the box does not have comes back empty rather than as an error: a UPS without a sysName is still a UPS.
func snmpGet(host, community string, oids [][]int) ([]string, error) {
	addr := host
	if !strings.Contains(addr, ":") {
		addr = net.JoinHostPort(addr, snmpPort)
	}
	conn, err := net.DialTimeout("udp", addr, snmpTimeout)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(snmpTimeout)); err != nil {
		return nil, err
	}

	requestID := rand.Int31n(1 << 30)
	packet, err := snmpRequest(community, requestID, oids)
	if err != nil {
		return nil, err
	}
	if _, err := conn.Write(packet); err != nil {
		return nil, err
	}

	buf := make([]byte, 8192)
	n, err := conn.Read(buf)
	if err != nil {
		return nil, err
	}
	return snmpValues(buf[:n], len(oids))
}

// snmpRequest builds a GetRequest. The shape is fixed, so it is written field by field rather than through
// a struct with tags — the PDU tag (0xa0) is not something encoding/asn1 produces on its own.
func snmpRequest(community string, requestID int32, oids [][]int) ([]byte, error) {
	var varbinds []byte
	for _, oid := range oids {
		name, err := asn1.Marshal(asn1.ObjectIdentifier(oid))
		if err != nil {
			return nil, err
		}
		value := []byte{0x05, 0x00} // NULL: the question, not the answer
		varbinds = append(varbinds, seq(0x30, append(name, value...))...)
	}

	version, err := asn1.Marshal(snmpVersion)
	if err != nil {
		return nil, err
	}
	comm, err := asn1.Marshal([]byte(community))
	if err != nil {
		return nil, err
	}
	id, err := asn1.Marshal(requestID)
	if err != nil {
		return nil, err
	}
	zero, err := asn1.Marshal(0)
	if err != nil {
		return nil, err
	}

	pdu := append([]byte{}, id...)
	pdu = append(pdu, zero...) // error-status
	pdu = append(pdu, zero...) // error-index
	pdu = append(pdu, seq(0x30, varbinds)...)

	body := append([]byte{}, version...)
	body = append(body, comm...)
	body = append(body, seq(0xa0, pdu)...) // GetRequest
	return seq(0x30, body), nil
}

// seq wraps content in a tag with its length, the one piece of BER this file writes by hand.
func seq(tag byte, content []byte) []byte {
	out := []byte{tag}
	switch n := len(content); {
	case n < 0x80:
		out = append(out, byte(n))
	case n < 0x100:
		out = append(out, 0x81, byte(n))
	default:
		out = append(out, 0x82, byte(n>>8), byte(n))
	}
	return append(out, content...)
}

// snmpValues pulls the values out of a GetResponse, in order. Anything that is not a value we can print —
// noSuchObject, an unexpected type — comes back as an empty string.
func snmpValues(packet []byte, want int) ([]string, error) {
	var message asn1.RawValue
	if _, err := asn1.Unmarshal(packet, &message); err != nil {
		return nil, err
	}
	rest := message.Bytes

	var version, community asn1.RawValue
	var err error
	if rest, err = asn1.Unmarshal(rest, &version); err != nil {
		return nil, err
	}
	if rest, err = asn1.Unmarshal(rest, &community); err != nil {
		return nil, err
	}
	var pdu asn1.RawValue
	if _, err = asn1.Unmarshal(rest, &pdu); err != nil {
		return nil, err
	}
	if pdu.Tag != 2 && pdu.Class != asn1.ClassContextSpecific {
		return nil, errors.New("not an SNMP response")
	}

	body := pdu.Bytes
	for i := 0; i < 3; i++ { // request-id, error-status, error-index
		var skip asn1.RawValue
		if body, err = asn1.Unmarshal(body, &skip); err != nil {
			return nil, err
		}
	}
	var list asn1.RawValue
	if _, err = asn1.Unmarshal(body, &list); err != nil {
		return nil, err
	}

	out := make([]string, 0, want)
	items := list.Bytes
	for len(items) > 0 && len(out) < want {
		var vb asn1.RawValue
		items, err = asn1.Unmarshal(items, &vb)
		if err != nil {
			return nil, err
		}
		var name, value asn1.RawValue
		after, err := asn1.Unmarshal(vb.Bytes, &name)
		if err != nil {
			return nil, err
		}
		if _, err := asn1.Unmarshal(after, &value); err != nil {
			return nil, err
		}
		out = append(out, snmpText(value))
	}
	for len(out) < want {
		out = append(out, "")
	}
	return out, nil
}

func snmpText(v asn1.RawValue) string {
	switch {
	case v.Class == asn1.ClassUniversal && v.Tag == asn1.TagOctetString:
		return strings.TrimSpace(strings.Map(printable, string(v.Bytes)))
	case v.Class == asn1.ClassUniversal && v.Tag == asn1.TagOID:
		var oid asn1.ObjectIdentifier
		if _, err := asn1.Unmarshal(append([]byte{0x06, byte(len(v.Bytes))}, v.Bytes...), &oid); err == nil {
			return oid.String()
		}
		return ""
	case v.Class == asn1.ClassUniversal && v.Tag == asn1.TagInteger:
		var n int
		if _, err := asn1.Unmarshal(append([]byte{0x02, byte(len(v.Bytes))}, v.Bytes...), &n); err == nil {
			return fmt.Sprintf("%d", n)
		}
		return ""
	default:
		return ""
	}
}

// a box may answer with a banner that has line breaks in it; a device name is one line
func printable(r rune) rune {
	if r == '\n' || r == '\r' || r == '\t' {
		return ' '
	}
	if r < 0x20 {
		return -1
	}
	return r
}
