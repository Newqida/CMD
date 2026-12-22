package main

import (
	"net"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeSwitch answers SNMPv2c the way a switch does: reading with one community, changing with another.
type fakeSwitch struct {
	mu   sync.Mutex
	vals map[string]snmpVar
	sets []string
	conn net.PacketConn
}

func oidKey(oid []int) string {
	parts := make([]string, len(oid))
	for i, n := range oid {
		parts[i] = string(rune(n + 1)) // sorts as numbers do
	}
	return strings.Join(parts, "")
}

func (f *fakeSwitch) put(oid []int, tag byte, val []byte) {
	f.vals[oidKey(oid)] = snmpVar{oid: oid, tag: tag, val: val}
}

func at(base []int, more ...int) []int { return append(append([]int{}, base...), more...) }

func (f *fakeSwitch) serve() {
	buf := make([]byte, 65535)
	for {
		n, from, err := f.conn.ReadFrom(buf)
		if err != nil {
			return
		}
		msg, _, _ := readBER(buf[:n])
		parts, _ := readAll(msg.body, 3)
		who, pdu := string(parts[1].body), parts[2]
		p, _ := readAll(pdu.body, 4)
		binds, _ := readAll(p[3].body, 0)
		if who != "public" && who != "private" {
			continue
		}
		f.mu.Lock()
		status, out := 0, []byte{}
		add := func(v snmpVar) { out = append(out, tlv(berSeq, berOid(v.oid), tlv(v.tag, v.val))...) }
		for _, b := range binds {
			pair, _ := readAll(b.body, 2)
			oid := readOid(pair[0].body)
			switch pdu.tag {
			case pduSet:
				if who != "private" {
					status = 6
					continue
				}
				v := snmpVar{oid: oid, tag: pair[1].tag, val: append([]byte{}, pair[1].body...)}
				f.vals[oidKey(oid)] = v
				f.sets = append(f.sets, oidKey(oid))
				add(v)
			case pduGet:
				if v, ok := f.vals[oidKey(oid)]; ok {
					add(v)
				} else {
					add(snmpVar{oid: oid, tag: 0x80})
				}
			case pduBulk:
				keys := []string{}
				for k := range f.vals {
					if k > oidKey(oid) {
						keys = append(keys, k)
					}
				}
				slices.Sort(keys)
				for _, k := range keys[:min(len(keys), 20)] {
					add(f.vals[k])
				}
			}
		}
		f.mu.Unlock()
		_, _ = f.conn.WriteTo(tlv(berSeq, berInt(1), tlv(berString, parts[1].body),
			tlv(pduReply, berInt(readInt(p[0].body)), berInt(status), berInt(0), tlv(berSeq, out))), from)
	}
}

func newFakeSwitch(t *testing.T, write string) (*fakeSwitch, *switchReader) {
	t.Helper()
	conn, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	f := &fakeSwitch{vals: map[string]snmpVar{}, conn: conn}
	num := func(n int) []byte { return berInt(n)[2:] }
	f.put(oidSysDescr, berString, []byte("ProCurve J4900B Switch 2626, revision H.10.119, ROM"))
	f.put(oidSysName, berString, []byte("SW"))
	f.put(oidSysUpTime, 0x43, num(1000))
	for i := 1; i <= 3; i++ {
		f.put(at(oidIf, 3, i), berInteger, num(6))
		f.put(at(oidIf, 7, i), berInteger, num(1))
		f.put(at(oidIf, 8, i), berInteger, num(1))
		f.put(at(oidBridgeIf, i), berInteger, num(i))
		f.put(at(oidPvid, i), berUnsigned, num(1))
	}
	// 1 — copper, 2 — fibre, 3 — something of the maker's own
	f.put(at(oidMauType, 1, 1), berOID, berOid(at(mauType, 30))[2:])
	f.put(at(oidMauType, 2, 1), berOID, berOid(at(mauType, 26))[2:])
	f.put(at(oidMauType, 3, 1), berOID, berOid([]int{1, 3, 6, 1, 4, 1, 11, 5})[2:])
	f.put(at(oidVlanStatic, 1, 1), berString, []byte("DEFAULT"))
	f.put(at(oidVlanStatic, 1, 20), berString, []byte("CAMS"))
	f.put(at(oidVlanStatic, 2, 1), berString, []byte{0xe0})
	f.put(at(oidVlanStatic, 4, 1), berString, []byte{0xe0})
	f.put(at(oidVlanStatic, 2, 20), berString, []byte{0x40}) // port 2, tagged
	f.put(at(oidVlanStatic, 4, 20), berString, []byte{0x00})
	f.put(at(oidPoe, 3, 1, 3), berInteger, num(1))
	f.put(at(oidPoe, 6, 1, 3), berInteger, num(3))
	go f.serve()
	cfg := &Config{ConfigFile: filepath.Join(t.TempDir(), "conf")}
	return f, newSwitchReader(cfg, Source{ID: "s", Kind: "snmp", Address: conn.LocalAddr().String()}, &sourceSecret{Password: "public", WritePassword: write})
}

func (f *fakeSwitch) learn(port int, mac net.HardwareAddr) {
	oid := append([]int{}, oidFdb...)
	for _, b := range mac {
		oid = append(oid, int(b))
	}
	f.put(oid, berInteger, []byte{byte(port)})
}

func TestSwitchTellsItsPorts(t *testing.T) {
	_, r := newFakeSwitch(t, "")
	res := r.read(time.Now())
	if res.Status != "ok" || res.Port != nil {
		t.Fatalf("%+v", res)
	}
	p := res.Switch.Ports
	if p[0].Medium != "rj45" || p[1].Medium != "sfp" || p[2].Medium != "" {
		t.Errorf("the socket in use: %q %q %q", p[0].Medium, p[1].Medium, p[2].Medium)
	}
	if p[1].VLAN != 1 || !slices.Equal(p[1].Tagged, []int{20}) || len(p[0].Tagged) != 0 {
		t.Errorf("VLANs of port 2: %d %v", p[1].VLAN, p[1].Tagged)
	}
	if p[2].PoE != "feeding" || p[0].PoE != "" {
		t.Errorf("power over Ethernet: %q %q", p[2].PoE, p[0].PoE)
	}
	if len(res.Switch.VLANs) != 2 || res.Switch.VLANs[1].Name != "CAMS" {
		t.Errorf("%+v", res.Switch.VLANs)
	}
}

func TestSwitchPortIsSetOnceAndAsAsked(t *testing.T) {
	f, r := newFakeSwitch(t, "private")
	f.learn(3, net.HardwareAddr{2, 0, 0, 0, 0, 9})
	r.read(time.Now())
	vlan, name, off := 20, "Camera", false
	r.setPortWish(&PortWish{ID: "a", Index: 3, VLAN: &vlan, Alias: &name, Admin: &off, PoE: &off})
	if res := r.read(time.Now()); res.Port == nil || res.Port.State != "done" || res.Switch.Ports[2].Alias != name {
		t.Fatalf("%+v, and the port told with it: %+v", res.Port, res.Switch.Ports[2])
	}
	f.mu.Lock()
	sets := len(f.sets)
	got := func(oid ...int) byte { v := f.vals[oidKey(oid)].val; return v[len(v)-1] }
	if got(at(oidPvid, 3)...) != 20 || got(at(oidVlanStatic, 4, 20)...) != 0x20 || got(at(oidVlanStatic, 2, 20)...) != 0x60 || got(at(oidVlanStatic, 2, 1)...) != 0xc0 {
		t.Error("the port is not in the new VLAN alone")
	}
	if got(at(oidIfAdmin, 3)...) != 2 || got(at(oidPoe, 3, 1, 3)...) != 2 || string(f.vals[oidKey(at(oidIfAlias, 3))].val) != name {
		t.Error("off, no power and the name were not all set")
	}
	f.mu.Unlock()
	res := r.read(time.Now())
	if len(f.sets) != sets || res.Port.ID != "a" {
		t.Error("the same asking was carried out twice")
	}
	if p := res.Switch.Ports[2]; p.VLAN != 20 || p.PoE != "off" || p.Alias != name {
		t.Errorf("the change is not seen at once: %+v", p)
	}
}

func TestSwitchPortRefusals(t *testing.T) {
	off, name := false, "x"
	var own net.HardwareAddr
	list, _ := net.Interfaces()
	for _, i := range list {
		if len(i.HardwareAddr) == 6 {
			own = i.HardwareAddr
		}
	}
	for _, c := range []struct {
		what, write, allowed, want string
		wish                       PortWish
		mac                        net.HardwareAddr
	}{
		{"a login that may only read", "", "on", "refused", PortWish{Alias: &name}, nil},
		{"forbidden on this machine", "private", "off", "not-allowed", PortWish{Alias: &name}, nil},
		{"the port CMD comes through", "private", "on", "own-port", PortWish{Admin: &off}, own},
		{"its name may change", "private", "on", "done", PortWish{Alias: &name}, own},
	} {
		if c.want == "own-port" && own == nil {
			continue
		}
		f, r := newFakeSwitch(t, c.write)
		f.learn(1, net.HardwareAddr{2, 0, 0, 0, 0, 1})
		if c.mac != nil {
			f.learn(1, c.mac)
		}
		if err := setAllowed(r.cfg, "ports", []string{c.allowed}); err != nil {
			t.Fatal(err)
		}
		c.wish.ID, c.wish.Index = "w", 1
		r.setPortWish(&c.wish)
		if got := r.read(time.Now()).Port; got == nil || got.State != c.want {
			t.Errorf("%s: %+v, want %s", c.what, got, c.want)
		}
		if c.want != "done" && len(f.sets) > 0 {
			t.Errorf("%s: something was changed", c.what)
		}
	}
}

func TestGateways(t *testing.T) {
	routes := "Iface Destination Gateway\neth0 00000000 0100000A 0003\neth0 0000000A 00000000 0001\n"
	arp := "IP address HW type Flags HW address Mask Device\n10.0.0.1 0x1 0x2 AA:bb:cc:dd:ee:01 * eth0\n10.0.0.2 0x1 0x2 aa:bb:cc:dd:ee:02 * eth0\n"
	if got := gatewaysFrom(routes, arp); !slices.Equal(got, []string{"aa:bb:cc:dd:ee:01"}) {
		t.Errorf("%v", got)
	}
}
