package main

// IPMI 2.0 over the network (RMCP+), as far as reading sensors needs it. By hand and on the standard library, like
// SNMP: a management controller from 2009 has no Redfish and shows a TLS nobody accepts any more, but it speaks this.
//
// The session the sensors are read in is always opened with the USER privilege, whatever the account may do. A controller
// refuses such a session anything that changes it — power, fans, settings — so reading cannot do harm even by mistake.
// The fans (fans.go) open one of their own, for a moment, and only where an administrator allowed it.
//
// Packets are authenticated and encrypted (cipher suite 17, or 3 on older controllers). The password itself never
// travels; both sides prove they know it, and the controller has to do so first.

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1" //nolint:gosec // cipher suite 3 is all an older controller offers
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"hash"
	"net"
	"time"
)

const (
	ipmiPort     = "623"
	ipmiWait     = 2 * time.Second
	ipmiTries    = 3
	ipmiUser     = 0x02 // privilege level
	ipmiAdmin    = 0x04 // …for the fans alone
	ipmiNameOnly = 0x10 // look the account up by its name alone
)

const (
	payloadIPMI      = 0x00
	payloadOpen      = 0x10
	payloadOpenReply = 0x11
	payloadRAKP1     = 0x12
	payloadRAKP2     = 0x13
	payloadRAKP3     = 0x14
	payloadRAKP4     = 0x15
	payloadSealed    = 0xc0 // encrypted and authenticated
)

type ipmiSuite struct {
	auth, integrity, conf byte
	hash                  func() hash.Hash
	proof                 int // how much of the last handshake proof is sent
	mac                   int // how much of each packet's authentication code is sent
}

var ipmiSuites = []ipmiSuite{
	{3, 4, 1, sha256.New, 16, 16}, // 17: SHA-256, AES-128
	{1, 1, 1, sha1.New, 12, 12},   // 3: SHA-1, AES-128
}

type ipmiSession struct {
	level    byte
	conn     net.Conn
	suite    ipmiSuite
	own, bmc uint32
	out      uint32 // sequence number of the session
	seq      byte   // sequence number of the request inside it
	k1       []byte
	aes      cipher.Block
}

// ipmiTalk is a conversation with a controller: over the network (ipmiSession) or from inside the server (ipmilocal_linux.go).
type ipmiTalk interface {
	ask(netFn, cmd byte, data ...byte) ([]byte, error)
	close()
}

// ipmiRefusal is a completion code other than "done".
type ipmiRefusal struct{ code byte }

func (e *ipmiRefusal) Error() string {
	return fmt.Sprintf("the controller refused (code %02x)", e.code)
}

var errIpmiSilent = &sourceError{"no-answer", "no answer over IPMI (UDP 623) — is IPMI over LAN switched on in the controller?"}

func mac(h func() hash.Hash, key []byte, parts ...[]byte) []byte {
	m := hmac.New(h, key)
	for _, p := range parts {
		m.Write(p)
	}
	return m.Sum(nil)
}

func le32(v uint32) []byte { return binary.LittleEndian.AppendUint32(nil, v) }

func ipmiPacket(kind byte, session, seq uint32, payload []byte) []byte {
	p := []byte{0x06, 0x00, 0xff, 0x07, 0x06, kind}
	p = append(p, le32(session)...)
	p = append(p, le32(seq)...)
	p = binary.LittleEndian.AppendUint16(p, uint16(len(payload)))
	return append(p, payload...)
}

// ipmiUnpack takes a packet apart: its payload type, session and sequence numbers, and what it carries.
func ipmiUnpack(p []byte) (kind byte, session, seq uint32, payload []byte, ok bool) {
	if len(p) < 16 || p[0] != 0x06 || p[3] != 0x07 || p[4] != 0x06 {
		return
	}
	n := int(binary.LittleEndian.Uint16(p[14:16]))
	if len(p) < 16+n {
		return
	}
	return p[5], binary.LittleEndian.Uint32(p[6:10]), binary.LittleEndian.Uint32(p[10:14]), p[16 : 16+n], true
}

// ipmiDialAs opens a session with this privilege and the best cipher suite the controller takes.
func ipmiDialAs(address, user, password string, level byte) (*ipmiSession, error) {
	if len(user) > 16 || len(password) > 20 {
		return nil, &sourceError{"wrong-login", "IPMI takes a user name of up to 16 characters and a password of up to 20"}
	}
	var err error
	for _, suite := range ipmiSuites {
		var s *ipmiSession
		if s, err = ipmiOpen(address, user, password, suite, level); err == nil {
			return s, nil
		}
		if !errors.Is(err, errIpmiSuite) {
			return nil, err
		}
	}
	return nil, &sourceError{"error", "the controller offers no encryption this agent accepts (cipher suites 17 and 3)"}
}

var errIpmiSuite = errors.New("cipher suite not taken")

func ipmiOpen(address, user, password string, suite ipmiSuite, level byte) (*ipmiSession, error) {
	conn, err := net.Dial("udp", address)
	if err != nil {
		return nil, errIpmiSilent
	}
	s := &ipmiSession{conn: conn, suite: suite, level: level}
	if err := s.handshake(user, password); err != nil {
		conn.Close()
		return nil, err
	}
	return s, nil
}

func (s *ipmiSession) handshake(user, password string) error {
	random := make([]byte, 20)
	if _, err := rand.Read(random); err != nil {
		return err
	}
	rc := random[:16]
	s.own = binary.LittleEndian.Uint32(random[16:]) | 1 // never zero

	open := append([]byte{0, s.level, 0, 0}, le32(s.own)...)
	for i, alg := range []byte{s.suite.auth, s.suite.integrity, s.suite.conf} {
		open = append(open, byte(i), 0, 0, 8, alg, 0, 0, 0)
	}
	r, err := s.exchange(payloadOpen, payloadOpenReply, open)
	if err != nil {
		return err
	}
	switch {
	case r[1] == 0x01:
		return &sourceError{"error", "the controller has no free session — it is tried again shortly"}
	case r[1] != 0:
		return errIpmiSuite
	case len(r) < 12:
		return errors.New("a short answer from the controller")
	}
	s.bmc = binary.LittleEndian.Uint32(r[8:12])

	role := s.level | ipmiNameOnly
	who := append([]byte{role, byte(len(user))}, user...)
	key := []byte(password)
	r, err = s.exchange(payloadRAKP1, payloadRAKP2,
		bytes.Join([][]byte{{0, 0, 0, 0}, le32(s.bmc), rc, {role, 0, 0, byte(len(user))}, []byte(user)}, nil))
	if err != nil {
		return err
	}
	size := s.suite.hash().Size()
	switch {
	case r[1] == 0x0d:
		return &sourceError{"wrong-login", "the controller does not know this user, or IPMI over LAN is not allowed for it"}
	case r[1] == 0x09 || r[1] == 0x0a || r[1] == 0x0e:
		return &sourceError{"no-rights", "the controller does not let this user read over the network (IPMI privilege USER)"}
	case r[1] == 0x04 || r[1] == 0x05 || r[1] == 0x10 || r[1] == 0x11:
		return errIpmiSuite
	case r[1] != 0:
		return fmt.Errorf("the controller ended the login (code %02x)", r[1])
	case len(r) < 40+size:
		return errors.New("a short answer from the controller")
	}
	rm, guid := r[8:24], r[24:40]
	if !hmac.Equal(r[40:40+size], mac(s.suite.hash, key, le32(s.own), le32(s.bmc), rc, rm, guid, who)) {
		return &sourceError{"wrong-login", "the controller has another password for this user"}
	}

	sik := mac(s.suite.hash, key, rc, rm, who)
	r, err = s.exchange(payloadRAKP3, payloadRAKP4,
		bytes.Join([][]byte{{0, 0, 0, 0}, le32(s.bmc), mac(s.suite.hash, key, rm, le32(s.own), who)}, nil))
	if err != nil {
		return err
	}
	if r[1] != 0 {
		return &sourceError{"wrong-login", fmt.Sprintf("the controller did not accept the password (code %02x)", r[1])}
	}
	if len(r) < 8+s.suite.proof || !hmac.Equal(r[8:8+s.suite.proof], mac(s.suite.hash, sik, rc, le32(s.bmc), guid)[:s.suite.proof]) {
		return errors.New("the controller did not prove who it is")
	}
	s.k1 = mac(s.suite.hash, sik, bytes.Repeat([]byte{1}, 20))
	s.aes, err = aes.NewCipher(mac(s.suite.hash, sik, bytes.Repeat([]byte{2}, 20))[:16])
	return err
}

// exchange is one step of the handshake, which travels in the open and outside any session. The answer it gives is
// at least two bytes long.
func (s *ipmiSession) exchange(ask, reply byte, payload []byte) ([]byte, error) {
	buf := make([]byte, 1500)
	for try := 0; try < ipmiTries; try++ {
		if _, err := s.conn.Write(ipmiPacket(ask, 0, 0, payload)); err != nil {
			return nil, errIpmiSilent
		}
		_ = s.conn.SetReadDeadline(time.Now().Add(ipmiWait))
		for {
			n, err := s.conn.Read(buf)
			if err != nil {
				var ne net.Error
				if errors.As(err, &ne) && ne.Timeout() {
					break
				}
				return nil, errIpmiSilent // nothing listens there
			}
			if kind, _, _, body, ok := ipmiUnpack(buf[:n]); ok && kind == reply && len(body) >= 2 {
				return append([]byte{}, body...), nil
			}
		}
	}
	return nil, errIpmiSilent
}

func checksum(b []byte) byte {
	var sum byte
	for _, x := range b {
		sum += x
	}
	return -sum
}

// ask sends one request inside the session and gives the data of its answer.
func (s *ipmiSession) ask(netFn, cmd byte, data ...byte) ([]byte, error) {
	s.seq = (s.seq + 1) & 0x3f
	head := []byte{0x20, netFn << 2}
	body := append([]byte{0x81, s.seq << 2, cmd}, data...)
	msg := append(append(head, checksum(head)), append(body, checksum(body))...)
	buf := make([]byte, 1500)
	for try := 0; try < ipmiTries; try++ {
		p, err := s.sealed(msg)
		if err != nil {
			return nil, err
		}
		if _, err := s.conn.Write(p); err != nil {
			return nil, errIpmiSilent
		}
		_ = s.conn.SetReadDeadline(time.Now().Add(ipmiWait))
		for {
			n, err := s.conn.Read(buf)
			if err != nil {
				break
			}
			m := s.opened(buf[:n])
			// requester, netFn, checksum, responder, sequence, command, completion code, data, checksum
			if len(m) < 8 || m[1]>>2 != netFn|1 || m[4]>>2 != s.seq || m[5] != cmd {
				continue
			}
			if m[6] != 0 {
				return nil, &ipmiRefusal{m[6]}
			}
			return append([]byte{}, m[7:len(m)-1]...), nil
		}
	}
	return nil, errIpmiSilent
}

func (s *ipmiSession) sealed(msg []byte) ([]byte, error) {
	iv := make([]byte, aes.BlockSize)
	if _, err := rand.Read(iv); err != nil {
		return nil, err
	}
	pad := (aes.BlockSize - (len(msg)+1)%aes.BlockSize) % aes.BlockSize
	plain := append([]byte{}, msg...)
	for i := 1; i <= pad; i++ {
		plain = append(plain, byte(i))
	}
	plain = append(plain, byte(pad))
	cipher.NewCBCEncrypter(s.aes, iv).CryptBlocks(plain, plain)
	s.out++
	p := ipmiPacket(payloadSealed, s.bmc, s.out, append(iv, plain...))
	// what is authenticated starts after the four bytes of RMCP and has to be a multiple of four long
	fill := (4 - (len(p)-4+2)%4) % 4
	p = append(p, bytes.Repeat([]byte{0xff}, fill)...)
	p = append(p, byte(fill), 0x07)
	return append(p, mac(s.suite.hash, s.k1, p[4:])[:s.suite.mac]...), nil
}

// opened gives the message inside a packet of this session, or nil when the packet is not one.
func (s *ipmiSession) opened(p []byte) []byte {
	kind, session, _, body, ok := ipmiUnpack(p)
	end := len(p) - s.suite.mac
	if !ok || kind != payloadSealed || session != s.own || end < 16+len(body)+2 {
		return nil
	}
	if !hmac.Equal(p[end:], mac(s.suite.hash, s.k1, p[4:end])[:s.suite.mac]) {
		return nil
	}
	if len(body) < 2*aes.BlockSize || len(body)%aes.BlockSize != 0 {
		return nil
	}
	plain := make([]byte, len(body)-aes.BlockSize)
	cipher.NewCBCDecrypter(s.aes, body[:aes.BlockSize]).CryptBlocks(plain, body[aes.BlockSize:])
	pad := int(plain[len(plain)-1])
	if pad >= aes.BlockSize || pad+1 > len(plain) {
		return nil
	}
	return plain[:len(plain)-1-pad]
}

// close gives the session back: a controller has only a handful of them.
func (s *ipmiSession) close() {
	if p, err := s.sealedClose(); err == nil {
		_, _ = s.conn.Write(p)
	}
	_ = s.conn.Close()
}

func (s *ipmiSession) sealedClose() ([]byte, error) {
	s.seq = (s.seq + 1) & 0x3f
	head := []byte{0x20, 0x06 << 2}
	body := append([]byte{0x81, s.seq << 2, 0x3c}, le32(s.bmc)...)
	return s.sealed(append(append(head, checksum(head)), append(body, checksum(body))...))
}
