package main

// Reading a switch over SNMP: what it is, its ports with their link and counters, and which addresses it has learned
// on each port. The community goes in as the password with no user name (SNMPv2c); a user name makes it SNMPv3.

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
)

const (
	switchMaxPorts = 1024
	switchMaxMACs  = 4096
)

type SwitchPort struct {
	Index int    `json:"index"`
	Name  string `json:"name"`
	Alias string `json:"alias,omitempty"`
	MAC   string `json:"mac,omitempty"`
	Type  int    `json:"type"`
	Admin bool   `json:"admin"`
	Up    bool   `json:"up"`
	Mbps  uint64 `json:"mbps"`
	// which socket carries the link, on a port that has two: rj45 / sfp; empty — the switch does not say
	Medium string `json:"medium,omitempty"`
	// since the box started, in octets
	In  uint64 `json:"in"`
	Out uint64 `json:"out"`
	// its settings (switchset.go): the untagged VLAN, the tagged ones, power over Ethernet — off / on / feeding
	VLAN   int    `json:"vlan,omitempty"`
	Tagged []int  `json:"tagged,omitempty"`
	PoE    string `json:"poe,omitempty"`
	// this machine is connected through it
	Own bool `json:"own,omitempty"`
}

// SwitchReport is what the hub stores about a switch.
type SwitchReport struct {
	Device ReportedDevice `json:"device"`
	Uptime uint64         `json:"uptime"` // seconds
	Ports  []SwitchPort   `json:"ports"`
	VLANs  []SwitchVLAN   `json:"vlans,omitempty"`
	// learned addresses, by the index of the port: left out when this round did not ask
	Learned map[int][]string `json:"learned,omitempty"`
}

type switchReader struct {
	cfg     *Config
	src     Source
	secret  *sourceSecret
	session *snmpSession
	// what does not change between two looks
	device    *ReportedDevice
	deviceAt  time.Time
	learnedAt time.Time
	noMau     bool // it has no table of what is plugged in: not asked again

	settings   portSettings
	settingsAt time.Time
	own        map[int]bool
	portWish   atomic.Pointer[PortWish]
	portDone   *PortReport
}

func newSwitchReader(cfg *Config, s Source, secret *sourceSecret) *switchReader {
	return &switchReader{cfg: cfg, src: s, secret: secret}
}

func (r *switchReader) read(now time.Time) *SourceResult {
	report, err := r.gather(now)
	if err == nil {
		before := r.portDone
		port := r.tendPort(report, now)
		// changed just now: what is sent with the answer is the port as it became, not as it was
		if port != before && port != nil && port.State == "done" {
			if again, err := r.gather(now); err == nil {
				report = again
			}
		}
		return &SourceResult{Status: "ok", Switch: report, Port: port}
	}
	// a broken conversation is started afresh next time: the box may have restarted, or changed its keys
	if r.session != nil {
		r.session.close()
		r.session = nil
	}
	var known *sourceError
	if errors.As(err, &known) {
		return &SourceResult{Status: known.status, Detail: known.detail}
	}
	return &SourceResult{Status: "error", Detail: err.Error()}
}

var (
	oidSysUpTime = []int{1, 3, 6, 1, 2, 1, 1, 3, 0}
	oidIf        = []int{1, 3, 6, 1, 2, 1, 2, 2, 1}
	oidIfX       = []int{1, 3, 6, 1, 2, 1, 31, 1, 1, 1}
	oidEntity    = []int{1, 3, 6, 1, 2, 1, 47, 1, 1, 1, 1}
	oidBridgeIf  = []int{1, 3, 6, 1, 2, 1, 17, 1, 4, 1, 2}
	oidMauType   = []int{1, 3, 6, 1, 2, 1, 26, 2, 1, 1, 3}
	oidFdb       = []int{1, 3, 6, 1, 2, 1, 17, 4, 3, 1, 2}
	oidFdbVlan   = []int{1, 3, 6, 1, 2, 1, 17, 7, 1, 2, 2, 1, 2}
)

func column(table []int, n int) []int { return append(append([]int{}, table...), n) }

func (r *switchReader) gather(now time.Time) (*SwitchReport, error) {
	if r.session == nil {
		s, err := dialSNMP(r.src.Address, r.src.Username, r.secret)
		if err != nil {
			return nil, err
		}
		r.session = s
	}
	s := r.session
	if r.device == nil || now.Sub(r.deviceAt) > everyHalf {
		d, err := readSwitchDevice(s, r.src.Address)
		if err != nil {
			return nil, err
		}
		r.device, r.deviceAt = d, now
	}
	up, err := s.get(oidSysUpTime)
	if err != nil {
		return nil, err
	}
	report := &SwitchReport{Device: *r.device}
	if len(up) > 0 {
		report.Uptime = up[0].number() / 100
	}

	ports := map[int]*SwitchPort{}
	order := []int{}
	// each column fills one field; the first one says which ports there are
	each := func(oid []int, required bool, set func(p *SwitchPort, v snmpVar)) error {
		rows, err := s.table(oid)
		if err != nil {
			if required {
				return err
			}
			return nil
		}
		for _, v := range rows {
			i := v.oid[len(v.oid)-1]
			p := ports[i]
			if p == nil {
				if !required || len(order) >= switchMaxPorts {
					continue
				}
				p = &SwitchPort{Index: i}
				ports[i] = p
				order = append(order, i)
			}
			set(p, v)
		}
		return nil
	}
	if err := each(column(oidIf, 3), true, func(p *SwitchPort, v snmpVar) { p.Type = int(v.number()) }); err != nil {
		return nil, err
	}
	if len(order) == 0 {
		return nil, &sourceError{"no-rights", "it answers, but shows no ports — the community or the user may look at too little"}
	}
	if err := each(column(oidIf, 8), true, func(p *SwitchPort, v snmpVar) { p.Up = v.number() == 1 }); err != nil {
		return nil, err
	}
	for _, c := range []struct {
		oid []int
		set func(p *SwitchPort, v snmpVar)
	}{
		{column(oidIf, 2), func(p *SwitchPort, v snmpVar) { p.Name = v.text() }},
		{column(oidIf, 5), func(p *SwitchPort, v snmpVar) { p.Mbps = v.number() / 1e6 }},
		{column(oidIf, 6), func(p *SwitchPort, v snmpVar) { p.MAC = macText(v.val) }},
		{column(oidIf, 7), func(p *SwitchPort, v snmpVar) { p.Admin = v.number() == 1 }},
		{column(oidIf, 10), func(p *SwitchPort, v snmpVar) { p.In = v.number() }},
		{column(oidIf, 16), func(p *SwitchPort, v snmpVar) { p.Out = v.number() }},
		// the extended table, where there is one: short names, people's own names, 64-bit counters
		{column(oidIfX, 1), func(p *SwitchPort, v snmpVar) {
			if t := v.text(); t != "" {
				p.Name = t
			}
		}},
		{column(oidIfX, 18), func(p *SwitchPort, v snmpVar) { p.Alias = v.text() }},
		{column(oidIfX, 15), func(p *SwitchPort, v snmpVar) {
			if n := v.number(); n > 0 {
				p.Mbps = n
			}
		}},
		{column(oidIfX, 6), func(p *SwitchPort, v snmpVar) { p.In = v.number() }},
		{column(oidIfX, 10), func(p *SwitchPort, v snmpVar) { p.Out = v.number() }},
	} {
		if err := each(c.oid, false, c.set); err != nil {
			return nil, err
		}
	}
	if !r.noMau {
		media, err := mediaInUse(s)
		r.noMau = err == nil && len(media) == 0
		for i, m := range media {
			if p := ports[i]; p != nil && p.Up {
				p.Medium = m
			}
		}
	}
	for _, i := range order {
		report.Ports = append(report.Ports, *ports[i])
	}

	if now.Sub(r.learnedAt) >= everyFive {
		if learned := learnedAddresses(s); learned != nil {
			report.Learned = learned
			r.own = ownPorts(learned)
		}
		r.learnedAt = now
	}
	if now.Sub(r.settingsAt) >= switchSettingsEvery {
		r.settings, r.settingsAt = readPortSettings(s, ports), now
	}
	r.fillSettings(report)
	return report, nil
}

// copperMau and fibreMau are the numbers of dot3MauType (IANA-MAU-MIB) that go into a jack and into a cage. The rest,
// and what a maker numbers its own way, says nothing.
var (
	copperMau = map[int]bool{5: true, 10: true, 11: true, 14: true, 15: true, 16: true, 19: true, 20: true, 29: true, 30: true, 54: true}
	fibreMau  = map[int]bool{12: true, 13: true, 17: true, 18: true, 21: true, 22: true, 23: true, 24: true, 25: true, 26: true, 27: true, 28: true,
		31: true, 32: true, 33: true, 34: true, 35: true, 36: true, 37: true, 38: true, 39: true, 40: true, 41: true,
		44: true, 45: true, 46: true, 47: true, 48: true, 49: true, 50: true, 51: true, 52: true, 53: true, 55: true}
	mauType = []int{1, 3, 6, 1, 2, 1, 26, 4}
)

func mediumOf(v snmpVar) string {
	if v.tag != berOID {
		return ""
	}
	t := readOid(v.val)
	if !under(mauType, t) || len(t) != len(mauType)+1 {
		return ""
	}
	switch n := t[len(mauType)]; {
	case copperMau[n]:
		return "rj45"
	case fibreMau[n]:
		return "sfp"
	}
	return ""
}

// mediaInUse says what each port is connected with, by the index of the port. A row is named port.unit; a port with two
// units of different kinds has said nothing.
func mediaInUse(s *snmpSession) (map[int]string, error) {
	rows, err := s.table(oidMauType)
	if err != nil {
		return nil, err
	}
	out := map[int]string{}
	for _, v := range rows {
		if len(v.oid) != len(oidMauType)+2 {
			continue
		}
		i, m := v.oid[len(oidMauType)], mediumOf(v)
		if had, ok := out[i]; ok && had != m {
			m = ""
		}
		out[i] = m
	}
	return out, nil
}

func macText(b []byte) string {
	if len(b) != 6 {
		return ""
	}
	return fmt.Sprintf("%02x:%02x:%02x:%02x:%02x:%02x", b[0], b[1], b[2], b[3], b[4], b[5])
}

// learnedAddresses reads the forwarding table: the address is the last six numbers of the row's name, the value is
// a bridge port, and another table says which interface that is.
func learnedAddresses(s *snmpSession) map[int][]string {
	bridge, err := s.table(oidBridgeIf)
	if err != nil {
		return nil
	}
	ifOf := map[int]int{}
	for _, v := range bridge {
		ifOf[v.oid[len(v.oid)-1]] = int(v.number())
	}
	rows, err := s.table(oidFdbVlan)
	if err != nil || len(rows) == 0 {
		if rows, err = s.table(oidFdb); err != nil {
			return nil
		}
	}
	out, seen, count := map[int][]string{}, map[string]bool{}, 0
	for _, v := range rows {
		if len(v.oid) < 6 || count >= switchMaxMACs {
			continue
		}
		port := int(v.number())
		if i, ok := ifOf[port]; ok {
			port = i
		}
		mac := make([]byte, 6)
		for i, n := range v.oid[len(v.oid)-6:] {
			mac[i] = byte(n)
		}
		text := macText(mac)
		if port == 0 || seen[fmt.Sprint(port, text)] {
			continue
		}
		seen[fmt.Sprint(port, text)] = true
		out[port] = append(out[port], text)
		count++
	}
	return out
}

var revisionRE = regexp.MustCompile(`(?i)\b(?:revision|version|software version)\s*:?\s*([A-Za-z0-9][A-Za-z0-9.()_-]+)`)

// hpDescr is how the switches of HP, ProCurve and Aruba introduce themselves: "ProCurve J4900B Switch 2626, revision
// H.10.119, …". The part number goes into brackets, where the hub's drawings expect a variant.
var hpDescr = regexp.MustCompile(`^(?:HP |HPE |Aruba |ProCurve )*(J[A-Z]?[0-9]{3,4}[A-Z]) (?:ProCurve )?([^,]+), revision`)

func modelFromDescr(descr string) string {
	if m := hpDescr.FindStringSubmatch(descr); m != nil {
		return strings.TrimSpace(m[2]) + " (" + m[1] + ")"
	}
	return ""
}

func readSwitchDevice(s *snmpSession, address string) (*ReportedDevice, error) {
	sys, err := s.get(oidSysDescr, oidSysName, oidSysObjectID)
	if err != nil {
		return nil, err
	}
	d := &ReportedDevice{Address: address}
	if len(sys) >= 2 {
		d.Description, d.Name = sys[0].text(), sys[1].text()
	}
	if d.Description == "" && d.Name == "" {
		return nil, &sourceError{"no-rights", "it answers, but says nothing about itself"}
	}
	d.Kind, d.Vendor, d.Model = snmpKindOf(d.Description), snmpVendorOf(d.Description), modelFromDescr(d.Description)
	if m := revisionRE.FindStringSubmatch(d.Description); m != nil {
		d.Firmware = strings.TrimRight(m[1], ".,")
	}
	// ENTITY-MIB: the row whose class is "chassis" (3), or a stack (11), carries the model and the serial
	classes, err := s.table(column(oidEntity, 5))
	if err != nil {
		return d, nil
	}
	chassis := 0
	for _, v := range classes {
		if n := v.number(); n == 3 {
			chassis = v.oid[len(v.oid)-1]
			break
		}
	}
	if chassis == 0 {
		return d, nil
	}
	oids := [][]int{}
	for _, c := range []int{2, 9, 10, 11, 12, 13} {
		oids = append(oids, append(column(oidEntity, c), chassis))
	}
	vars, err := s.get(oids...)
	if err != nil || len(vars) < 6 {
		return d, nil
	}
	first := func(values ...string) string {
		for _, v := range values {
			if v != "" {
				return v
			}
		}
		return ""
	}
	d.Serial = vars[3].text()
	d.Vendor = first(d.Vendor, vars[4].text())
	known := d.Model
	d.Model = first(known, vars[5].text(), vars[0].text())
	// a part number alone ("J9280A") says little to a person; the description has the name they know
	if name := vars[0].text(); known == "" && name != "" && !strings.Contains(name, d.Model) && len(name) < 60 {
		d.Model = strings.TrimSpace(name + " " + d.Model)
	}
	d.Firmware = first(d.Firmware, vars[2].text(), vars[1].text())
	if d.Kind == "other" {
		d.Kind = "switch"
	}
	return d, nil
}
