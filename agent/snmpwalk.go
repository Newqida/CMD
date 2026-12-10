package main

// Walking an SNMP tree, for the sample-capture tool and nothing else.
//
// Collecting needs four questions and no more (snmp.go), which is why that file has only GET. Adding a
// model CMD has never seen needs the opposite: everything the box is willing to say, so that whoever adds
// it can see where this vendor keeps the amps, the battery charge or the port list — without the box being
// in the room. That is a walk, and it lives here so the everyday path stays as small as it was.
//
// GETNEXT, one OID at a time: the oldest and most widely answered form. GETBULK would be fewer packets and
// one more thing to go wrong on a box from 2009.

import (
	"encoding/asn1"
	"fmt"
	"math/rand"
	"net"
	"strings"
	"time"
)

// Bounds, because a walk of someone else's switch must end. A sample is a sample, not an inventory.
const (
	walkMaxValues  = 4000
	walkSubtreeCap = 1500
	walkTimeout    = 25 * time.Second
	walkStepWait   = 3 * time.Second
)

// NamedValue is one answer: the OID that holds it and what it said, both as text — the point of a sample is
// to be read by a person, in a file, possibly a year later.
type NamedValue struct {
	OID   string `json:"oid"`
	Value string `json:"value"`
}

// snmpWalk asks for everything under root. It stops at the end of the subtree, at the caps above, or at the
// first silence — a box that stopped answering has said all it is going to say.
func snmpWalk(host, community string, root []int, cap int) ([]NamedValue, error) {
	addr := host
	if !strings.Contains(addr, ":") {
		addr = net.JoinHostPort(addr, snmpPort)
	}
	conn, err := net.DialTimeout("udp", addr, snmpTimeout)
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	prefix := oidString(root) + "."
	out := []NamedValue{}
	current := append([]int{}, root...)
	until := time.Now().Add(walkTimeout)
	buf := make([]byte, 65535)

	for len(out) < cap && time.Now().Before(until) {
		if err := conn.SetDeadline(time.Now().Add(walkStepWait)); err != nil {
			return out, err
		}
		packet, err := snmpNextRequest(community, rand.Int31n(1<<30), current)
		if err != nil {
			return out, err
		}
		if _, err := conn.Write(packet); err != nil {
			return out, err
		}
		n, err := conn.Read(buf)
		if err != nil {
			// nothing more came: what was already read is still a sample
			if len(out) > 0 {
				return out, nil
			}
			return out, err
		}
		next, err := snmpNamedValue(buf[:n])
		if err != nil {
			return out, err
		}
		// off the end of the subtree, or a box that keeps answering with the same OID: either way, done
		if next.OID == "" || !strings.HasPrefix(next.OID+".", prefix) && next.OID != oidString(root) {
			return out, nil
		}
		if len(out) > 0 && out[len(out)-1].OID == next.OID {
			return out, nil
		}
		out = append(out, next)
		current, err = oidInts(next.OID)
		if err != nil {
			return out, nil
		}
	}
	return out, nil
}

// snmpNextRequest is snmpRequest with the GetNextRequest tag (0xa1) and a single varbind. The body is built
// the same way, by hand, for the same reason: encoding/asn1 does not produce a context tag on its own.
func snmpNextRequest(community string, requestID int32, oid []int) ([]byte, error) {
	name, err := asn1.Marshal(asn1.ObjectIdentifier(oid))
	if err != nil {
		return nil, err
	}
	varbind := seq(0x30, append(name, 0x05, 0x00))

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
	pdu = append(pdu, seq(0x30, varbind)...)

	body := append([]byte{}, version...)
	body = append(body, comm...)
	body = append(body, seq(0xa1, pdu)...) // GetNextRequest
	return seq(0x30, body), nil
}

// snmpNamedValue reads the one varbind of a GetNextResponse, name included — which is the difference from
// snmpValues: a walk is useless without knowing which OID answered.
func snmpNamedValue(packet []byte) (NamedValue, error) {
	var message asn1.RawValue
	if _, err := asn1.Unmarshal(packet, &message); err != nil {
		return NamedValue{}, err
	}
	rest := message.Bytes

	var skip asn1.RawValue
	var err error
	for i := 0; i < 2; i++ { // version, community
		if rest, err = asn1.Unmarshal(rest, &skip); err != nil {
			return NamedValue{}, err
		}
	}
	var pdu asn1.RawValue
	if _, err = asn1.Unmarshal(rest, &pdu); err != nil {
		return NamedValue{}, err
	}
	body := pdu.Bytes
	for i := 0; i < 3; i++ { // request-id, error-status, error-index
		if body, err = asn1.Unmarshal(body, &skip); err != nil {
			return NamedValue{}, err
		}
	}
	var list asn1.RawValue
	if _, err = asn1.Unmarshal(body, &list); err != nil {
		return NamedValue{}, err
	}
	if len(list.Bytes) == 0 {
		return NamedValue{}, nil // the end of the tree: an empty varbind list
	}
	var vb asn1.RawValue
	if _, err = asn1.Unmarshal(list.Bytes, &vb); err != nil {
		return NamedValue{}, err
	}
	var name, value asn1.RawValue
	after, err := asn1.Unmarshal(vb.Bytes, &name)
	if err != nil {
		return NamedValue{}, err
	}
	if _, err := asn1.Unmarshal(after, &value); err != nil {
		return NamedValue{}, err
	}

	var oid asn1.ObjectIdentifier
	if _, err := asn1.Unmarshal(seq(0x06, name.Bytes), &oid); err != nil {
		return NamedValue{}, err
	}
	return NamedValue{OID: oid.String(), Value: walkText(value)}, nil
}

// walkText adds the types a walk runs into that a four-question GET never does: counters, gauges, uptime,
// addresses. An end-of-tree marker and anything genuinely unreadable come back as a word in angle brackets
// rather than as an empty string — in a sample, "the box answered something I cannot render" is itself
// information.
func walkText(v asn1.RawValue) string {
	if v.Class == asn1.ClassContextSpecific {
		switch v.Tag {
		case 0: // noSuchObject
			return "<noSuchObject>"
		case 1: // noSuchInstance
			return "<noSuchInstance>"
		case 2: // endOfMibView
			return "<endOfMibView>"
		}
	}
	if v.Class == asn1.ClassApplication {
		switch v.Tag {
		case 0: // IpAddress
			parts := make([]string, 0, len(v.Bytes))
			for _, b := range v.Bytes {
				parts = append(parts, fmt.Sprintf("%d", b))
			}
			return strings.Join(parts, ".")
		case 1, 2, 3, 6: // Counter32, Gauge32, TimeTicks, Counter64
			var n uint64
			for _, b := range v.Bytes {
				n = n<<8 | uint64(b)
			}
			return fmt.Sprintf("%d", n)
		}
	}
	if text := snmpText(v); text != "" {
		return text
	}
	if v.Class == asn1.ClassUniversal && v.Tag == asn1.TagNull {
		return ""
	}
	// an OctetString that was genuinely empty, or a type nothing here renders: say which
	if v.Class == asn1.ClassUniversal && v.Tag == asn1.TagOctetString {
		return ""
	}
	return fmt.Sprintf("<class %d tag %d, %d bytes>", v.Class, v.Tag, len(v.Bytes))
}

func oidString(oid []int) string {
	parts := make([]string, 0, len(oid))
	for _, n := range oid {
		parts = append(parts, fmt.Sprintf("%d", n))
	}
	return strings.Join(parts, ".")
}

func oidInts(s string) ([]int, error) {
	parts := strings.Split(strings.TrimPrefix(s, "."), ".")
	out := make([]int, 0, len(parts))
	for _, p := range parts {
		var n int
		if _, err := fmt.Sscanf(p, "%d", &n); err != nil {
			return nil, fmt.Errorf("%q is not an OID", s)
		}
		out = append(out, n)
	}
	return out, nil
}
