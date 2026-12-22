package main

// Settings of a switch's ports over SNMP: on or off, the name, the untagged VLAN, power over Ethernet. The tables are the
// standard ones (IF-MIB, Q-BRIDGE-MIB, POWER-ETHERNET-MIB), so any maker's switch that follows them can be set; Cisco
// keeps the VLAN of a port in a table of its own, and that one is known here as well.
//
//   - an admin asks for one change of one port in CMD; nothing is ever changed that nobody asked for;
//   - the administrator of THIS machine did not forbid it: `cmd-agent ports off` (allow.go);
//   - the login has to be one that may write: a community for writing beside the one for reading, or an SNMPv3 user;
//   - the port this machine itself is connected through is not turned off and not moved to another VLAN: the switch
//     would be out of reach, and nobody could take the change back from CMD.

import (
	"errors"
	"fmt"
	"net"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const portsSetting = "CMD_AGENT_PORTS"

// PortWish is one change of one port. A field that is absent stays as it is.
type PortWish struct {
	ID    string  `json:"id"`
	Index int     `json:"index"`
	Admin *bool   `json:"admin"`
	Alias *string `json:"alias"`
	VLAN  *int    `json:"vlan"`
	PoE   *bool   `json:"poe"`
}

// PortReport says what came of it. State: done / refused / not-allowed / own-port / unsupported / error.
type PortReport struct {
	ID     string `json:"id"`
	State  string `json:"state"`
	Detail string `json:"detail,omitempty"`
}

type SwitchVLAN struct {
	ID   int    `json:"id"`
	Name string `json:"name,omitempty"`
}

// portSettings is what the switch says about the settings of its ports, by the index of the port.
type portSettings struct {
	vlans  []SwitchVLAN
	vlan   map[int]int
	tagged map[int][]int
	poe    map[int]string // off / on (nothing takes it) / feeding
	poeRow map[int][]int  // where its switch is
	bridge map[int]int    // interface → bridge port
	cisco  bool
}

const switchSettingsEvery = time.Minute

var (
	oidIfAdmin      = []int{1, 3, 6, 1, 2, 1, 2, 2, 1, 7}
	oidIfAlias      = []int{1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 18}
	oidPvid         = []int{1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 5, 1, 1}
	oidVlanStatic   = []int{1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 3, 1} // 1 name, 2 egress ports, 4 untagged ports
	oidPoe          = []int{1, 3, 6, 1, 2, 1, 105, 1, 1, 1}      // 3 on or off, 6 what it does
	oidCiscoVlan    = []int{1, 3, 6, 1, 4, 1, 9, 9, 68, 1, 2, 2, 1, 2}
	oidCiscoVlans   = []int{1, 3, 6, 1, 4, 1, 9, 9, 46, 1, 3, 1, 1, 4}
	portNameAllowed = regexp.MustCompile(`^[^\x00-\x1f\x7f]*$`)
)

const (
	pduSet      = 0xa3
	berUnsigned = 0x42
)

func (r *switchReader) setPortWish(w *PortWish) { r.portWish.Store(w) }

func inPortList(list []byte, port int) bool {
	at := (port - 1) / 8
	return port > 0 && at < len(list) && list[at]&(0x80>>((port-1)%8)) != 0
}

// withPort is the list with one port put in or taken out. Always a copy, never shorter than it was.
func withPort(list []byte, port int, in bool) []byte {
	at := (port - 1) / 8
	out := make([]byte, max(len(list), at+1))
	copy(out, list)
	if in {
		out[at] |= 0x80 >> ((port - 1) % 8)
	} else {
		out[at] &^= 0x80 >> ((port - 1) % 8)
	}
	return out
}

func readPortSettings(s *snmpSession, ports map[int]*SwitchPort) portSettings {
	out := portSettings{vlan: map[int]int{}, tagged: map[int][]int{}, poe: map[int]string{}, poeRow: map[int][]int{}, bridge: map[int]int{}}
	last := func(v snmpVar) int { return v.oid[len(v.oid)-1] }
	ifOf := map[int]int{}
	bridge, err := s.table(oidBridgeIf)
	if err != nil {
		return out
	}
	for _, v := range bridge {
		ifOf[last(v)] = int(v.number())
		out.bridge[int(v.number())] = last(v)
	}
	pvid, _ := s.table(oidPvid)
	for _, v := range pvid {
		if i, ok := ifOf[last(v)]; ok && ports[i] != nil {
			out.vlan[i] = int(v.number())
		}
	}
	if names, _ := s.table(column(oidVlanStatic, 1)); len(names) > 0 {
		for _, v := range names {
			out.vlans = append(out.vlans, SwitchVLAN{ID: last(v), Name: v.text()})
		}
		egress, _ := s.table(column(oidVlanStatic, 2))
		untagged, _ := s.table(column(oidVlanStatic, 4))
		plain := map[int][]byte{}
		for _, v := range untagged {
			plain[last(v)] = v.val
		}
		for _, v := range egress {
			for i, b := range out.bridge {
				if ports[i] != nil && inPortList(v.val, b) && !inPortList(plain[last(v)], b) {
					out.tagged[i] = append(out.tagged[i], last(v))
				}
			}
		}
	} else if rows, _ := s.table(oidCiscoVlan); len(rows) > 0 {
		out.cisco = true
		for _, v := range rows {
			if ports[last(v)] != nil {
				out.vlan[last(v)] = int(v.number())
			}
		}
		names, _ := s.table(oidCiscoVlans)
		for _, v := range names {
			// 1002–1005 are Token Ring and FDDI, there on every Cisco and good for nothing here
			if id := last(v); id < 1002 || id > 1005 {
				out.vlans = append(out.vlans, SwitchVLAN{ID: id, Name: v.text()})
			}
		}
	}
	// a supply group has its ports numbered like the bridge has them; in a stack only the first box is certain
	on, _ := s.table(column(oidPoe, 3))
	does, _ := s.table(column(oidPoe, 6))
	feeding := map[string]bool{}
	for _, v := range does {
		feeding[fmt.Sprint(v.oid[len(v.oid)-2:])] = v.number() == 3
	}
	for _, v := range on {
		at := v.oid[len(v.oid)-2:]
		i, ok := ifOf[at[1]]
		if at[0] != 1 || !ok || ports[i] == nil {
			continue
		}
		switch {
		case v.number() != 1:
			out.poe[i] = "off"
		case feeding[fmt.Sprint(at)]:
			out.poe[i] = "feeding"
		default:
			out.poe[i] = "on"
		}
		out.poeRow[i] = append(column(oidPoe, 3), at...)
	}
	return out
}

func (r *switchReader) fillSettings(report *SwitchReport) {
	report.VLANs = r.settings.vlans
	for i := range report.Ports {
		p := &report.Ports[i]
		p.VLAN, p.Tagged, p.PoE, p.Own = r.settings.vlan[p.Index], r.settings.tagged[p.Index], r.settings.poe[p.Index], r.own[p.Index]
	}
}

// ── setting ──

// tendPort carries out what is asked, once per asking; the answer is repeated until the hub stops asking.
func (r *switchReader) tendPort(report *SwitchReport, now time.Time) *PortReport {
	w := r.portWish.Load()
	if w == nil {
		return nil
	}
	if r.portDone == nil || r.portDone.ID != w.ID {
		done := r.setPort(w, report)
		done.ID = w.ID
		r.portDone = &done
		r.settingsAt = time.Time{} // looked at afresh with the next round
	}
	return r.portDone
}

func (r *switchReader) setPort(w *PortWish, report *SwitchReport) PortReport {
	if !allowedHere(r.cfg, portsSetting) {
		return PortReport{State: "not-allowed"}
	}
	var port *SwitchPort
	for i := range report.Ports {
		if report.Ports[i].Index == w.Index {
			port = &report.Ports[i]
		}
	}
	if port == nil {
		return PortReport{State: "error", Detail: "the switch has no such port"}
	}
	if w.Alias != nil && (utf8.RuneCountInString(*w.Alias) > 64 || !portNameAllowed.MatchString(*w.Alias)) {
		return PortReport{State: "error", Detail: "not a name a port can have"}
	}
	cuts := (w.Admin != nil && !*w.Admin) || w.VLAN != nil || (w.PoE != nil && !*w.PoE)
	if cuts {
		// asked at this very moment: the cable may have been moved since the last look
		learned := learnedAddresses(r.session)
		if learned == nil {
			return PortReport{State: "error", Detail: "the switch does not say who is behind its ports, so it is not certain that this is not the port CMD reaches it through"}
		}
		if ownPorts(learned)[w.Index] {
			return PortReport{State: "own-port"}
		}
	}
	s, err := r.writer()
	if err != nil {
		return setFailed(err)
	}
	if s != r.session {
		defer s.close()
	}
	set := func(oid []int, tag byte, val []byte) error { return s.set([]snmpVar{{oid: oid, tag: tag, val: val}}) }
	if w.Alias != nil {
		if err := set(append(append([]int{}, oidIfAlias...), w.Index), berString, []byte(*w.Alias)); err != nil {
			return setFailed(err)
		}
	}
	if w.VLAN != nil {
		if err := r.moveVLAN(s, w.Index, *w.VLAN); err != nil {
			return setFailed(err)
		}
	}
	if w.PoE != nil {
		row := r.settings.poeRow[w.Index]
		if row == nil {
			return PortReport{State: "unsupported", Detail: "this port gives no power over Ethernet"}
		}
		if err := set(row, berInteger, []byte{truth(*w.PoE)}); err != nil {
			return setFailed(err)
		}
	}
	if w.Admin != nil {
		oid := append(append([]int{}, oidIfAdmin...), w.Index)
		if err := set(oid, berInteger, []byte{truth(*w.Admin)}); err != nil {
			return setFailed(err)
		}
		// some switches say yes and do nothing
		if v, err := r.session.get(oid); err == nil && len(v) == 1 && v[0].number() != uint64(truth(*w.Admin)) {
			return PortReport{State: "refused", Detail: "the switch took the change and did not apply it"}
		}
	}
	return PortReport{State: "done"}
}

// truth is TruthValue, and ifAdminStatus counts the same way: 1 — yes, 2 — no.
func truth(v bool) byte {
	if v {
		return 1
	}
	return 2
}

// moveVLAN makes one VLAN the untagged one of a port. The new one is entered first and the old one left last, so the
// port is never in none.
func (r *switchReader) moveVLAN(s *snmpSession, index, vlan int) error {
	known := false
	for _, v := range r.settings.vlans {
		known = known || v.ID == vlan
	}
	if !known {
		return &setError{"unsupported", "the switch has no such VLAN"}
	}
	number := berInt(vlan)[2:]
	if r.settings.cisco {
		return s.set([]snmpVar{{oid: append(append([]int{}, oidCiscoVlan...), index), tag: berInteger, val: number}})
	}
	port, was := r.settings.bridge[index], r.settings.vlan[index]
	if port == 0 || was == 0 {
		return &setError{"unsupported", "the switch does not say which VLAN this port is in"}
	}
	if was == vlan {
		return nil
	}
	list := func(col, id int) []int { return append(column(oidVlanStatic, col), id) }
	change := func(id int, in bool) error {
		vars, err := s.get(list(2, id), list(4, id))
		if err != nil {
			return err
		}
		if len(vars) != 2 || vars[0].tag != berString || vars[1].tag != berString {
			return &setError{"unsupported", "the switch does not show the ports of its VLANs"}
		}
		return s.set([]snmpVar{
			{oid: list(2, id), tag: berString, val: withPort(vars[0].val, port, in)},
			{oid: list(4, id), tag: berString, val: withPort(vars[1].val, port, in)},
		})
	}
	if err := change(vlan, true); err != nil {
		return err
	}
	if err := s.set([]snmpVar{{oid: append(append([]int{}, oidPvid...), port), tag: berUnsigned, val: number}}); err != nil {
		_ = change(vlan, false) // as it was
		return err
	}
	// many switches took the port out of the old one themselves; one that will not do it says so, and the port works
	_ = change(was, false)
	return nil
}

// setError is an answer the person gets as it is.
type setError struct{ state, detail string }

func (e *setError) Error() string { return e.state + ": " + e.detail }

func setFailed(err error) PortReport {
	var own *setError
	if errors.As(err, &own) {
		return PortReport{State: own.state, Detail: own.detail}
	}
	var known *sourceError
	if errors.As(err, &known) {
		if known.status == "no-answer" {
			// a switch says nothing at all to a community that may not write
			return PortReport{State: "refused", Detail: "no answer to the change: the community or the user may only read"}
		}
		return PortReport{State: "error", Detail: known.detail}
	}
	return PortReport{State: "error", Detail: err.Error()}
}

// writer is the conversation that may change things: the reading one with an SNMPv3 user, another one with the
// community for writing.
func (r *switchReader) writer() (*snmpSession, error) {
	if r.src.Username != "" || r.secret.WritePassword == "" {
		return r.session, nil
	}
	w := *r.secret
	w.Password = r.secret.WritePassword
	return dialSNMP(r.src.Address, "", &w)
}

// set changes values and hears whether the switch agreed.
func (s *snmpSession) set(vars []snmpVar) error {
	binds := []byte{}
	for _, v := range vars {
		binds = append(binds, tlv(berSeq, berOid(v.oid), tlv(v.tag, v.val))...)
	}
	pdu, err := s.talk(func(id int32) []byte {
		return tlv(pduSet, berInt(int(id)), berInt(0), berInt(0), tlv(berSeq, binds))
	})
	if err != nil {
		return err
	}
	switch pdu.status {
	case 0:
		return nil
	case 2, 4, 6, 16, 17: // noSuchName, readOnly, noAccess, authorizationError, notWritable
		return &setError{"refused", "the login may only read, or this setting cannot be changed over SNMP"}
	case 11, 18: // noCreation, inconsistentName
		return &setError{"unsupported", "the switch does not have this setting"}
	}
	return &setError{"refused", fmt.Sprintf("the switch refused the value (SNMP error %d)", pdu.status)}
}

// ownPorts are the ports this machine is heard on, or the router it reaches the hub through.
func ownPorts(learned map[int][]string) map[int]bool {
	mine := map[string]bool{}
	if list, err := net.Interfaces(); err == nil {
		for _, i := range list {
			if len(i.HardwareAddr) == 6 {
				mine[i.HardwareAddr.String()] = true
			}
		}
	}
	for _, m := range gatewayMACs() {
		mine[m] = true
	}
	out := map[int]bool{}
	for port, macs := range learned {
		for _, m := range macs {
			if mine[m] {
				out[port] = true
			}
		}
	}
	return out
}

// gatewayMACs reads the addresses of this machine's routers from the kernel's own tables; where there are none (another
// system), nothing is known.
func gatewayMACs() []string {
	routes, err := os.ReadFile("/proc/net/route")
	if err != nil {
		return nil
	}
	arp, err := os.ReadFile("/proc/net/arp")
	if err != nil {
		return nil
	}
	return gatewaysFrom(string(routes), string(arp))
}

func gatewaysFrom(routes, arp string) []string {
	via := map[string]bool{}
	for _, l := range strings.Split(routes, "\n") {
		f := strings.Fields(l)
		if len(f) < 3 || len(f[2]) != 8 || f[2] == "00000000" {
			continue
		}
		var b [4]byte
		if n, _ := fmt.Sscanf(f[2], "%02X%02X%02X%02X", &b[3], &b[2], &b[1], &b[0]); n == 4 {
			via[net.IP(b[:]).String()] = true
		}
	}
	out := []string{}
	for _, l := range strings.Split(arp, "\n") {
		if f := strings.Fields(l); len(f) >= 4 && via[f[0]] && f[3] != "00:00:00:00:00:00" {
			out = append(out, strings.ToLower(f[3]))
		}
	}
	return out
}
