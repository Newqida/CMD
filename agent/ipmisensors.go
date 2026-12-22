package main

// What an IPMI controller says about its sensors: the records that describe them (SDR, IPMI 2.0 section 43), and how a
// raw byte becomes degrees, turns or volts.

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"
)

const ipmiMaxRecords = 512

type ipmiSensor struct {
	number, lun byte
	name        string
	kind        string // temp / fan / volt / amp / watt
	format      byte   // 0 unsigned, 1 ones' complement, 2 two's complement
	linear      byte
	m, b        float64
	bExp, rExp  int
}

var ipmiKinds = map[byte]string{1: "temp", 4: "volt", 5: "amp", 6: "watt", 18: "fan"}

func signed(v, bits int) int {
	if v >= 1<<(bits-1) {
		v -= 1 << bits
	}
	return v
}

// parseSensor reads a full sensor record. Anything else — a compact record, a locator, a unit CMD does not draw —
// is not a reading and gives nil.
func parseSensor(r []byte) *ipmiSensor {
	if len(r) < 48 || r[3] != 0x01 || r[5] != 0x20 {
		return nil
	}
	kind := ipmiKinds[r[21]]
	format := r[20] >> 6
	if kind == "" || format == 3 || r[20]&0x07 != 0 || r[22] != 0 { // a rate, a percentage, a ratio
		return nil
	}
	s := &ipmiSensor{
		number: r[7], lun: r[6] & 3, kind: kind, format: format, linear: r[23] & 0x7f,
		m:    float64(signed(int(r[24])|int(r[25]>>6)<<8, 10)),
		b:    float64(signed(int(r[26])|int(r[27]>>6)<<8, 10)),
		rExp: signed(int(r[29]>>4), 4), bExp: signed(int(r[29]&0x0f), 4),
	}
	if s.linear > 11 {
		return nil
	}
	if n := int(r[47] & 0x1f); r[47]>>6 == 3 && len(r) >= 48+n {
		s.name = strings.TrimSpace(strings.Map(printable, strings.ToValidUTF8(string(r[48:48+n]), "")))
	}
	s.name = sensorName(s.name, kind, r[8]&0x7f, r[9]&0x7f)
	return s
}

var ofSupply = regexp.MustCompile(`(?i)ps\s*\d|psu|power supply`)

// sensorName says which processor or which supply it is where the record leaves that to the entity it belongs to:
// a Dell calls both its supplies' readings "Current", and every processor's "Temp".
func sensorName(name, kind string, entity, instance byte) string {
	if name == "" {
		name = kind
	}
	switch {
	case entity == 0x0a && instance > 0 && !ofSupply.MatchString(name):
		return fmt.Sprintf("PS%d %s", instance, name)
	case entity == 0x03 && instance > 0 && strings.EqualFold(name, "temp"):
		return fmt.Sprintf("CPU%d Temp", instance)
	}
	return name
}

func (s *ipmiSensor) value(raw byte) float64 {
	x := int(raw)
	if s.format != 0 {
		x = signed(x, 8)
		if s.format == 1 && x < 0 {
			x++
		}
	}
	y := (s.m*float64(x) + s.b*math.Pow10(s.bExp)) * math.Pow10(s.rExp)
	switch s.linear {
	case 1:
		y = math.Log(y)
	case 2:
		y = math.Log10(y)
	case 3:
		y = math.Log2(y)
	case 4:
		y = math.Exp(y)
	case 5:
		y = math.Pow(10, y)
	case 6:
		y = math.Exp2(y)
	case 7:
		y = 1 / y
	case 8:
		y *= y
	case 9:
		y = y * y * y
	case 10:
		y = math.Sqrt(y)
	case 11:
		y = math.Cbrt(y)
	}
	return math.Round(y*1000) / 1000
}

// reading turns the answer to Get Sensor Reading into a value; false when the sensor is switched off or has nothing
// to say, as the second processor's on a board with one.
func (s *ipmiSensor) reading(r []byte) (BMCSensor, bool) {
	if len(r) < 2 || r[1]&0x40 == 0 || r[1]&0x20 != 0 {
		return BMCSensor{}, false
	}
	v := s.value(r[0])
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return BMCSensor{}, false
	}
	state := 0
	if len(r) > 2 {
		switch {
		case r[2]&0x36 != 0: // critical or non-recoverable, low or high
			state = 2
		case r[2]&0x09 != 0:
			state = 1
		}
	}
	return BMCSensor{ID: int(s.lun)<<8 | int(s.number), Name: s.name, Type: s.kind, Value: v, State: state}, true
}

// ipmiRecords reads the whole sensor repository. In small pieces: older controllers refuse a record asked for whole.
func ipmiRecords(s ipmiTalk) ([]*ipmiSensor, error) {
	const piece = 16
	reserve := func() ([]byte, error) {
		r, err := s.ask(0x0a, 0x22)
		if err == nil && len(r) < 2 {
			err = errors.New("a short answer from the controller")
		}
		return r, err
	}
	res, err := reserve()
	if err != nil {
		return nil, err
	}
	out := []*ipmiSensor{}
	id := []byte{0, 0}
	restarts := 0
	for n := 0; n < ipmiMaxRecords; n++ {
		var rec, next []byte
		for want := 5; len(rec) < want; {
			r, err := s.ask(0x0a, 0x23, res[0], res[1], id[0], id[1], byte(len(rec)), byte(min(piece, want-len(rec))))
			var no *ipmiRefusal
			if errors.As(err, &no) && no.code == 0xc5 && restarts < 5 {
				// somebody else reserved the repository in between
				restarts++
				if res, err = reserve(); err != nil {
					return nil, err
				}
				rec = nil
				want = 5
				continue
			}
			if err != nil {
				return nil, err
			}
			if len(r) < 3 {
				return nil, errors.New("a short record from the controller")
			}
			next, rec = r[:2], append(rec, r[2:]...)
			if len(rec) == 5 {
				want = 5 + int(rec[4])
			}
		}
		if x := parseSensor(rec); x != nil {
			out = append(out, x)
		}
		if next[0] == 0xff && next[1] == 0xff || next[0] == id[0] && next[1] == id[1] {
			break
		}
		id = append([]byte{}, next...)
	}
	return out, nil
}

// ipmiMaker names the maker by the number every controller gives of itself (Get Device ID, IANA enterprise numbers).
func ipmiMaker(id []byte) string {
	if len(id) < 9 {
		return ""
	}
	switch int(id[6]) | int(id[7])<<8 | int(id[8]&0x0f)<<16 {
	case 674:
		return "Dell Inc."
	case 11, 47196:
		return "HPE"
	case 10876, 47488:
		return "Supermicro"
	case 19046:
		return "Lenovo"
	}
	return ""
}

// ipmiFRU gives maker, model and serial from the board's inventory record. Bytes are asked for a few at a time.
func ipmiFRU(s ipmiTalk) (vendor, model, serial string) {
	info, err := s.ask(0x0a, 0x10, 0)
	if err != nil || len(info) < 3 || info[2]&1 != 0 {
		return
	}
	size := min(int(info[0])|int(info[1])<<8, 2048)
	area := func(at, n int) []byte {
		out := []byte{}
		for len(out) < n && at+len(out) < size {
			o := at + len(out)
			r, err := s.ask(0x0a, 0x11, 0, byte(o), byte(o>>8), byte(min(16, n-len(out))))
			if err != nil || len(r) < 2 || r[0] == 0 {
				return nil
			}
			out = append(out, r[1:]...)
		}
		return out
	}
	head := area(0, 8)
	if len(head) < 8 || head[0]&0x0f != 1 {
		return
	}
	read := func(offset byte, skip int) []string {
		if offset == 0 {
			return nil
		}
		lead := area(int(offset)*8, 2)
		if len(lead) < 2 {
			return nil
		}
		return fruFields(area(int(offset)*8, int(lead[1])*8), skip)
	}
	// product: maker, name, part, version, serial …; board: maker, name, serial …
	if p := read(head[4], 3); len(p) >= 5 && p[1] != "" {
		return p[0], p[1], p[4]
	}
	if b := read(head[3], 6); len(b) >= 2 {
		return b[0], b[1], "" // the serial of a board is not the serial of the server
	}
	return
}

// fruFields reads the type/length strings of an area, starting after its fixed part. Only plain text is taken.
func fruFields(area []byte, skip int) []string {
	out := []string{}
	for i := skip; i < len(area) && area[i] != 0xc1; {
		n := int(area[i] & 0x3f)
		if i+1+n > len(area) {
			break
		}
		text := ""
		if area[i]>>6 == 3 {
			text = strings.TrimSpace(strings.Map(printable, strings.ToValidUTF8(string(area[i+1:i+1+n]), "")))
		}
		out = append(out, text)
		i += 1 + n
	}
	return out
}
