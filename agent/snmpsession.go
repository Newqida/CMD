package main

// An SNMP conversation that reads whole tables: GETBULK over SNMPv2c or SNMPv3 (USM — a user, authentication with
// MD5, SHA-1 or SHA-256, and AES-128 encryption). By hand and on the standard library, like snmp.go, which stays
// the short path for the four questions of `cmd-agent collect`. There is no SET here.

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/md5"  //nolint:gosec // RFC 3414: old switches speak nothing better
	"crypto/sha1" //nolint:gosec
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"errors"
	"fmt"
	"hash"
	"math/rand"
	"net"
	"strings"
	"time"
)

const (
	snmpWait     = 3 * time.Second
	snmpTries    = 2
	snmpBulk     = 20
	snmpTableCap = 8000
)

const (
	berInteger = 0x02
	berString  = 0x04
	berNull    = 0x05
	berOID     = 0x06
	berSeq     = 0x30
	pduGet     = 0xa0
	pduReply   = 0xa2
	pduBulk    = 0xa5
	pduReport  = 0xa8
)

type snmpVar struct {
	oid []int
	tag byte
	val []byte
}

func (v snmpVar) text() string {
	if v.tag != berString {
		return ""
	}
	return strings.TrimSpace(strings.Map(printable, strings.ToValidUTF8(string(v.val), "")))
}

func (v snmpVar) number() uint64 {
	switch v.tag {
	case berInteger, 0x41, 0x42, 0x43, 0x46, 0x47: // INTEGER, Counter32, Gauge32, TimeTicks, Counter64, Unsigned32
	default:
		return 0
	}
	var n uint64
	for _, b := range v.val {
		n = n<<8 | uint64(b)
	}
	return n
}

// v3User is SNMPv3's user-based security: what is agreed on with the box, and the keys made for it.
type v3User struct {
	name          string
	newHash       func() hash.Hash
	macLen        int
	authKey       []byte
	privKey       []byte
	engineID      []byte
	boots, uptime int
	at            time.Time // when uptime was learned
	salt          uint64
}

type snmpSession struct {
	conn      net.Conn
	community string
	user      *v3User
	password  string
	privPass  string
}

// dialSNMP opens a session; with a user it also agrees on the time and the keys (RFC 3414, 4: discovery).
func dialSNMP(address, username string, secret *sourceSecret) (*snmpSession, error) {
	if _, _, err := net.SplitHostPort(address); err != nil {
		address = net.JoinHostPort(strings.Trim(address, "[]"), snmpPort)
	}
	conn, err := net.DialTimeout("udp", address, snmpWait)
	if err != nil {
		return nil, &sourceError{"no-answer", "the address cannot be reached"}
	}
	s := &snmpSession{conn: conn}
	if username == "" {
		s.community = secret.Password
		return s, nil
	}
	s.user = &v3User{name: username, salt: rand.Uint64()}
	s.password, s.privPass = secret.Password, secret.PrivPassword
	if s.privPass == "" {
		s.privPass = s.password
	}
	switch secret.AuthProtocol {
	case "md5":
		s.user.newHash, s.user.macLen = md5.New, 12
	case "sha256":
		s.user.newHash, s.user.macLen = sha256.New, 24
	default:
		s.user.newHash, s.user.macLen = sha1.New, 12
	}
	if err := s.discover(); err != nil {
		conn.Close()
		return nil, err
	}
	return s, nil
}

func (s *snmpSession) close() { _ = s.conn.Close() }

func (s *snmpSession) discover() error {
	u := s.user
	reply, err := s.exchange(func(id int32) []byte { return s.v3Packet(id, buildPDU(pduGet, id, 0, 0, nil), false) })
	if err != nil {
		return err
	}
	if len(u.engineID) == 0 {
		_ = reply
		return &sourceError{"no-answer", "it answers, but not as SNMPv3"}
	}
	u.authKey = localKey(u.newHash, s.password, u.engineID)
	u.privKey = localKey(u.newHash, s.privPass, u.engineID)[:16]
	return nil
}

// localKey is RFC 3414 A.2: the pass phrase stretched over a megabyte, then tied to this one engine.
func localKey(newHash func() hash.Hash, pass string, engineID []byte) []byte {
	h := newHash()
	if pass != "" {
		chunk := []byte(strings.Repeat(pass, 64/len(pass)+2))
		for done := 0; done < 1<<20; done += 64 {
			at := done % len(pass)
			h.Write(chunk[at : at+64])
		}
	}
	ku := h.Sum(nil)
	h = newHash()
	h.Write(ku)
	h.Write(engineID)
	h.Write(ku)
	return h.Sum(nil)
}

// ── asking ──

func (s *snmpSession) get(oids ...[]int) ([]snmpVar, error) {
	return s.ask(pduGet, 0, 0, oids)
}

// table walks one column. It ends where the column ends, at the cap, or at an answer that does not move forward.
func (s *snmpSession) table(root []int) ([]snmpVar, error) {
	out := []snmpVar{}
	at := root
	for len(out) < snmpTableCap {
		rows, err := s.ask(pduBulk, 0, snmpBulk, [][]int{at})
		if err != nil {
			return out, err
		}
		if len(rows) == 0 {
			return out, nil
		}
		for _, v := range rows {
			if !under(root, v.oid) || v.tag >= 0x80 || !after(at, v.oid) {
				return out, nil
			}
			out = append(out, v)
			at = v.oid
		}
	}
	return out, nil
}

func under(root, oid []int) bool {
	if len(oid) <= len(root) {
		return false
	}
	for i := range root {
		if oid[i] != root[i] {
			return false
		}
	}
	return true
}

func after(a, b []int) bool {
	for i := 0; i < len(a) && i < len(b); i++ {
		if a[i] != b[i] {
			return b[i] > a[i]
		}
	}
	return len(b) > len(a)
}

func (s *snmpSession) ask(kind byte, nonRepeaters, max int, oids [][]int) ([]snmpVar, error) {
	pdu, err := s.talk(func(id int32) []byte { return buildPDU(kind, id, nonRepeaters, max, oids) })
	if err != nil {
		return nil, err
	}
	return pdu.vars, nil
}

func (s *snmpSession) talk(build func(id int32) []byte) (*snmpPDU, error) {
	for round := 0; ; round++ {
		pdu, err := s.exchange(func(id int32) []byte {
			p := build(id)
			if s.user != nil {
				return s.v3Packet(id, p, true)
			}
			return tlv(berSeq, berInt(1), tlv(berString, []byte(s.community)), p)
		})
		if err != nil {
			return nil, err
		}
		if pdu.kind == pduReport {
			// a clock that ran away (the box restarted) is corrected by the report itself; once is enough
			if code := reportCode(pdu.vars); code == 2 && round == 0 {
				continue
			} else {
				return nil, reportError(code)
			}
		}
		return pdu, nil
	}
}

// reportCode is N of usmStats N (1.3.6.1.6.3.15.1.1.N.0): what the box did not like about the last packet.
func reportCode(vars []snmpVar) int {
	base := []int{1, 3, 6, 1, 6, 3, 15, 1, 1}
	for _, v := range vars {
		if under(base, v.oid) {
			return v.oid[len(base)]
		}
	}
	return 0
}

func reportError(code int) error {
	switch code {
	case 3:
		return &sourceError{"wrong-login", "the switch knows no such user"}
	case 5:
		return &sourceError{"wrong-login", "the authentication password or protocol is not the one the switch has"}
	case 6:
		return &sourceError{"wrong-login", "the encryption password is not the one the switch has (AES-128 is used)"}
	case 1:
		return &sourceError{"wrong-login", "the switch has this user without authentication and encryption — authPriv is needed"}
	}
	return &sourceError{"error", "the switch refused the request"}
}

type snmpPDU struct {
	kind   byte
	id     int32
	status int // what it did not like about the request, 0 — nothing
	vars   []snmpVar
}

// exchange sends a request and waits for its own answer; anything else that arrives is passed over.
func (s *snmpSession) exchange(build func(id int32) []byte) (*snmpPDU, error) {
	buf := make([]byte, 65535)
	for try := 0; try < snmpTries; try++ {
		id := rand.Int31n(1<<30) + 1
		if _, err := s.conn.Write(build(id)); err != nil {
			return nil, &sourceError{"no-answer", "the address cannot be reached"}
		}
		until := time.Now().Add(snmpWait)
		for {
			_ = s.conn.SetReadDeadline(until)
			n, err := s.conn.Read(buf)
			if err != nil {
				var ne net.Error
				if errors.As(err, &ne) && ne.Timeout() {
					break
				}
				return nil, &sourceError{"no-answer", "nothing listens for SNMP at this address"}
			}
			pdu, msgID, err := s.parse(append([]byte{}, buf[:n]...))
			if err != nil {
				continue
			}
			if pdu.id == id || msgID == id {
				return pdu, nil
			}
		}
	}
	if s.user == nil {
		return nil, &sourceError{"no-answer", "no answer — the address or the community is wrong, or SNMP is off (a switch does not say which)"}
	}
	return nil, &sourceError{"no-answer", "no answer over SNMPv3"}
}

// ── packets ──

func tlv(tag byte, parts ...[]byte) []byte {
	content := []byte{}
	for _, p := range parts {
		content = append(content, p...)
	}
	if len(content) > 0xffff {
		return nil
	}
	return seq(tag, content)
}

func berInt(n int) []byte {
	b := []byte{}
	for v := n; ; v >>= 8 {
		b = append([]byte{byte(v)}, b...)
		if v < 0x80 {
			break
		}
	}
	return tlv(berInteger, b)
}

func berOid(oid []int) []byte {
	b := []byte{byte(oid[0]*40 + oid[1])}
	for _, n := range oid[2:] {
		part := []byte{byte(n & 0x7f)}
		for n >>= 7; n > 0; n >>= 7 {
			part = append([]byte{byte(n&0x7f) | 0x80}, part...)
		}
		b = append(b, part...)
	}
	return tlv(berOID, b)
}

func buildPDU(kind byte, id int32, a, b int, oids [][]int) []byte {
	binds := []byte{}
	for _, o := range oids {
		binds = append(binds, tlv(berSeq, berOid(o), []byte{berNull, 0})...)
	}
	return tlv(kind, berInt(int(id)), berInt(a), berInt(b), tlv(berSeq, binds))
}

// v3Packet wraps a PDU for the user. Before the engine is known the packet goes out bare: that is the discovery.
func (s *snmpSession) v3Packet(id int32, pdu []byte, secure bool) []byte {
	u := s.user
	flags := byte(0x04) // reportable
	mac, salt, name := []byte{}, []byte{}, []byte{}
	data := tlv(berSeq, tlv(berString, u.engineID), tlv(berString), pdu)
	boots, now := u.boots, u.uptime
	if !u.at.IsZero() {
		now += int(time.Since(u.at) / time.Second)
	}
	if secure {
		flags |= 0x03
		name = []byte(u.name)
		mac = make([]byte, u.macLen)
		u.salt++
		salt = make([]byte, 8)
		binary.BigEndian.PutUint64(salt, u.salt)
		data = tlv(berString, u.crypt(data, boots, now, salt, true))
	}
	head := tlv(berSeq, berInt(int(id)), berInt(65507), tlv(berString, []byte{flags}), berInt(3))
	usm := func(m []byte) []byte {
		return tlv(berString, tlv(berSeq, tlv(berString, u.engineID), berInt(boots), berInt(now),
			tlv(berString, name), tlv(berString, m), tlv(berString, salt)))
	}
	packet := tlv(berSeq, berInt(3), head, usm(mac), data)
	if secure {
		// the digest is taken over the packet with zeros in its place, then written there
		packet = tlv(berSeq, berInt(3), head, usm(u.sign(packet)), data)
	}
	return packet
}

func (u *v3User) sign(packet []byte) []byte {
	m := hmac.New(u.newHash, u.authKey)
	m.Write(packet)
	return m.Sum(nil)[:u.macLen]
}

// crypt is AES-128 in CFB mode with the vector of RFC 3826: the engine's boots and time, then the salt.
func (u *v3User) crypt(data []byte, boots, now int, salt []byte, seal bool) []byte {
	block, err := aes.NewCipher(u.privKey)
	if err != nil {
		return nil
	}
	iv := make([]byte, 8, 16)
	binary.BigEndian.PutUint32(iv, uint32(boots))
	binary.BigEndian.PutUint32(iv[4:], uint32(now))
	iv = append(iv, salt...)
	out := make([]byte, len(data))
	if seal {
		cipher.NewCFBEncrypter(block, iv).XORKeyStream(out, data)
	} else {
		cipher.NewCFBDecrypter(block, iv).XORKeyStream(out, data)
	}
	return out
}

type berValue struct {
	tag  byte
	body []byte
	raw  []byte
}

// readBER takes one value off the front. More forgiving than encoding/asn1 on purpose: switches write lengths
// longer than they need to, and the answer is still the answer.
func readBER(b []byte) (berValue, []byte, error) {
	bad := errors.New("not a readable packet")
	if len(b) < 2 {
		return berValue{}, nil, bad
	}
	n, at := int(b[1]), 2
	if n >= 0x80 {
		count := n & 0x7f
		if count == 0 || count > 4 || len(b) < 2+count {
			return berValue{}, nil, bad
		}
		n = 0
		for _, x := range b[2 : 2+count] {
			n = n<<8 | int(x)
		}
		at += count
	}
	if n < 0 || n > len(b)-at {
		return berValue{}, nil, bad
	}
	return berValue{tag: b[0], body: b[at : at+n], raw: b[:at+n]}, b[at+n:], nil
}

func readAll(b []byte, count int) ([]berValue, error) {
	out := []berValue{}
	for len(b) > 0 {
		v, rest, err := readBER(b)
		if err != nil {
			return nil, err
		}
		out, b = append(out, v), rest
	}
	if len(out) < count {
		return nil, errors.New("not a readable packet")
	}
	return out, nil
}

func readInt(b []byte) int {
	n := 0
	for _, x := range b {
		n = n<<8 | int(x)
	}
	return n
}

func readOid(b []byte) []int {
	if len(b) == 0 {
		return nil
	}
	first := int(b[0])
	out := []int{first / 40, first % 40}
	if first >= 80 {
		out = []int{2, first - 80}
	}
	n := 0
	for _, x := range b[1:] {
		n = n<<7 | int(x&0x7f)
		if x&0x80 == 0 {
			out = append(out, n)
			n = 0
		}
	}
	return out
}

func (s *snmpSession) parse(packet []byte) (*snmpPDU, int32, error) {
	msg, _, err := readBER(packet)
	if err != nil {
		return nil, 0, err
	}
	parts, err := readAll(msg.body, 3)
	if err != nil {
		return nil, 0, err
	}
	if s.user == nil {
		pdu, err := parsePDU(parts[2])
		return pdu, 0, err
	}
	if len(parts) < 4 || readInt(parts[0].body) != 3 {
		return nil, 0, errors.New("not SNMPv3")
	}
	head, err := readAll(parts[1].body, 4)
	if err != nil {
		return nil, 0, err
	}
	msgID := int32(readInt(head[0].body))
	flags := byte(0)
	if len(head[2].body) > 0 {
		flags = head[2].body[0]
	}
	outer, _, err := readBER(parts[2].body)
	if err != nil {
		return nil, 0, err
	}
	usm, err := readAll(outer.body, 6)
	if err != nil {
		return nil, 0, err
	}
	u := s.user
	boots, now := readInt(usm[1].body), readInt(usm[2].body)
	signed := false
	if flags&0x01 != 0 && u.authKey != nil {
		// usm's digest is a slice of the packet itself: zero it in place, sign, compare
		theirs := append([]byte{}, usm[4].body...)
		for i := range usm[4].body {
			usm[4].body[i] = 0
		}
		if len(theirs) != u.macLen || subtle.ConstantTimeCompare(u.sign(msg.raw), theirs) != 1 {
			return nil, 0, errors.New("the answer is not signed with this user's key")
		}
		signed = true
	}
	scoped := parts[3]
	if flags&0x02 != 0 {
		if !signed || len(usm[5].body) != 8 {
			return nil, 0, errors.New("an encrypted answer nobody signed")
		}
		plain, _, err := readBER(u.crypt(scoped.body, boots, now, usm[5].body, false))
		if err != nil {
			return nil, 0, err
		}
		scoped = plain
	}
	inner, err := readAll(scoped.body, 3)
	if err != nil {
		return nil, 0, err
	}
	pdu, err := parsePDU(inner[2])
	if err != nil {
		return nil, 0, err
	}
	// Only a report may come unsigned — a box cannot sign for a user it does not know. It can stop a reading, and
	// never put a figure into one.
	if !signed && pdu.kind != pduReport {
		return nil, 0, errors.New("an answer nobody signed")
	}
	if signed || len(u.engineID) == 0 {
		if len(u.engineID) == 0 {
			u.engineID = append([]byte{}, usm[0].body...)
		}
		u.boots, u.uptime, u.at = boots, now, time.Now()
	}
	return pdu, msgID, nil
}

func parsePDU(v berValue) (*snmpPDU, error) {
	if v.tag != pduReply && v.tag != pduReport {
		return nil, fmt.Errorf("not an answer")
	}
	parts, err := readAll(v.body, 4)
	if err != nil {
		return nil, err
	}
	pdu := &snmpPDU{kind: v.tag, id: int32(readInt(parts[0].body)), status: readInt(parts[1].body)}
	binds, err := readAll(parts[3].body, 0)
	if err != nil {
		return nil, err
	}
	for _, b := range binds {
		pair, err := readAll(b.body, 2)
		if err != nil {
			return nil, err
		}
		pdu.vars = append(pdu.vars, snmpVar{oid: readOid(pair[0].body), tag: pair[1].tag, val: pair[1].body})
	}
	return pdu, nil
}
