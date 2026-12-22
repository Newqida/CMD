package main

// Reading a server's management controller — iDRAC, iLO, XCC, a Supermicro BMC: temperatures, fans, supplies, watts.
// It is there when the server itself says nothing, even switched off. A controller that has Redfish is read over
// HTTPS; one too old for it over IPMI (ipmi.go). A person does not have to know which.

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

const (
	bmcTimeout  = 40 * time.Second // a busy controller at the end of a long line does take that
	bmcMaxReply = 2 << 20
	bmcRecords  = time.Hour // how long the description of the sensors is kept; the readings are asked every round
)

type BMCSensor struct {
	ID    int     `json:"id"`
	Name  string  `json:"name"`
	Type  string  `json:"type"` // temp / fan / volt / amp / watt
	Value float64 `json:"value"`
	State int     `json:"state"` // 0 good, 1 warning, 2 critical — by the controller's own thresholds
}

type BMCReport struct {
	Via      string      `json:"via"` // redfish / ipmi
	Vendor   string      `json:"vendor"`
	Model    string      `json:"model"`
	Serial   string      `json:"serial"`
	Firmware string      `json:"firmware"`
	Power    *bool       `json:"power,omitempty"`
	Sensors  []BMCSensor `json:"sensors"`
	// the disks it tells of, those behind the RAID controller too (sources_bmc_disks.go)
	Disks []DiskReading `json:"disks,omitempty"`
	// processors, memory modules, power supplies (parts.go)
	Parts []Part `json:"parts,omitempty"`
}

type bmcReader struct {
	certPin
	secret *sourceSecret
	web    string
	ipmi   string
	client *http.Client
	// once a controller has answered Redfish, a failure of it is a failure and not a reason to try the older way
	redfish bool
	// …and one that did not is asked again now and then: its firmware may have been brought up to date
	notRedfish time.Time
	// kept between rounds: opening a session costs a controller more than all its sensors
	session ipmiTalk
	// the controller of this very machine, asked through the kernel (ipmilocal_linux.go)
	local bool

	records   []*ipmiSensor
	recordsAt time.Time
	about     BMCReport

	fanWish atomic.Pointer[FanWish]
	fans    fanKeeper

	drives  []DiskReading
	disksAt time.Time

	partList []Part
	partsAt  time.Time

	// the Redfish session, and until when the password is sent instead
	token, tokenAt string
	basicUntil     time.Time
	systemPath     string

	rest      atomic.Bool
	powerWish atomic.Pointer[BMCPowerWish]
	powerDone *BMCPowerReport
}

// newLocalBMCReader reads the controller of the machine this runs on.
func newLocalBMCReader(cfg *Config, s Source) *bmcReader {
	return &bmcReader{certPin: certPin{cfg: cfg, src: s}, secret: &sourceSecret{}, local: true}
}

func newBMCReader(cfg *Config, s Source, secret *sourceSecret) *bmcReader {
	r := &bmcReader{certPin: certPin{cfg: cfg, src: s}, secret: secret}
	host, port, err := net.SplitHostPort(s.Address)
	if err != nil {
		host, port = strings.Trim(s.Address, "[]"), "443"
	}
	r.web, r.ipmi = "https://"+net.JoinHostPort(host, port), net.JoinHostPort(host, ipmiPort)
	r.client = &http.Client{
		Timeout: bmcTimeout,
		// a login is not carried to another address; an iLO sends a path without its last slash to the one with it
		CheckRedirect: func(to *http.Request, via []*http.Request) error {
			if len(via) > 2 || to.URL.Scheme != via[0].URL.Scheme || to.URL.Host != via[0].URL.Host {
				return http.ErrUseLastResponse
			}
			return nil
		},
		Transport: &http.Transport{
			TLSHandshakeTimeout: 8 * time.Second, IdleConnTimeout: 2 * time.Minute,
			TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: true, VerifyConnection: r.verify}, //nolint:gosec // pinned: certPin
		},
	}
	return r
}

func (r *bmcReader) read(now time.Time) *SourceResult {
	power := r.tendPower()
	rep, err := r.gather(now)
	res := &SourceResult{BMC: rep, Power: power}
	if err != nil {
		rep = nil
	}
	if !r.rest.Load() {
		res.Fans = r.tendFans(rep, now)
	}
	if res.BMC != nil && res.BMC.Via == "redfish" {
		res.Fingerprint = r.seen
	}
	var known *sourceError
	switch {
	case err == nil:
		res.Status = "ok"
	case errors.As(err, &known):
		res.Status, res.Detail, res.BMC = known.status, known.detail, nil
	default:
		res.Status, res.Detail, res.BMC = "error", err.Error(), nil
	}
	return res
}

func (r *bmcReader) gather(now time.Time) (*BMCReport, error) {
	if r.local {
		return r.readIPMI(now)
	}
	look := r.notRedfish.IsZero() || now.Sub(r.notRedfish) > bmcRecords
	if look {
		has, err := r.hasRedfish()
		if err != nil {
			return nil, err
		}
		if has {
			return r.readRedfish(now)
		}
	}
	rep, err := r.readIPMI(now)
	switch {
	case err != nil:
		r.notRedfish = time.Time{} // whatever stands there next may be another controller
	case look:
		r.notRedfish = now
	}
	return rep, err
}

func (r *bmcReader) close() {
	if r.fans.held > 0 {
		_ = r.freeFans(time.Now())
	}
	if r.session != nil {
		r.session.close()
		r.session = nil
	}
	r.signOut()
}

// ── IPMI ──

func (r *bmcReader) dial(level byte) (ipmiTalk, error) {
	if r.local {
		return ipmiOpenLocal()
	}
	s, err := ipmiDialAs(r.ipmi, r.src.Username, r.secret.Password, level)
	if err != nil {
		return nil, err // not s: a nil session inside an interface is not nil
	}
	return s, nil
}

func (r *bmcReader) readIPMI(now time.Time) (*BMCReport, error) {
	if r.session != nil {
		if rep, err := r.readSensors(r.session, now); err == nil {
			return rep, nil
		}
		// the controller restarted, or gave the session to somebody else: once more from the start
		r.close()
	}
	s, err := r.dial(ipmiUser)
	if err != nil {
		return nil, err
	}
	r.session = s
	rep, err := r.readSensors(s, now)
	if err != nil {
		r.close()
	}
	return rep, err
}

func (r *bmcReader) readSensors(s ipmiTalk, now time.Time) (*BMCReport, error) {
	if r.records == nil || now.Sub(r.recordsAt) > bmcRecords {
		list, err := ipmiRecords(s)
		if err != nil {
			return nil, err
		}
		r.records, r.recordsAt = list, now
		r.about = BMCReport{Via: "ipmi"}
		r.about.Vendor, r.about.Model, r.about.Serial = ipmiFRU(s)
		if d, err := s.ask(0x06, 0x01); err == nil && len(d) >= 4 {
			r.about.Firmware = bcdVersion(d[2], d[3])
			if r.about.Vendor == "" {
				r.about.Vendor = ipmiMaker(d) // an iDRAC6 leaves the maker out of the inventory record
			}
		}
	}
	rep := r.about
	rep.Sensors = []BMCSensor{}
	if c, err := s.ask(0x00, 0x01); err == nil && len(c) > 0 {
		on := c[0]&1 != 0
		rep.Power = &on
	}
	for _, x := range r.records {
		if x.lun != 0 {
			continue
		}
		a, err := s.ask(0x04, 0x2d, x.number)
		var no *ipmiRefusal
		if errors.As(err, &no) {
			continue // a sensor of something that is not there
		}
		if err != nil {
			return nil, err
		}
		if v, ok := x.reading(a); ok {
			rep.Sensors = append(rep.Sensors, v)
		}
	}
	// a board without a sensor for the whole machine's draw may still measure it (DCMI)
	if !hasWatts(rep.Sensors) {
		if d, err := s.ask(0x2c, 0x02, 0xdc, 0x01, 0x00, 0x00); err == nil && len(d) >= 3 && d[0] == 0xdc {
			if w := int(d[1]) | int(d[2])<<8; w > 0 {
				rep.Sensors = append(rep.Sensors, BMCSensor{ID: 1 << 16, Name: "Total Power", Type: "watt", Value: float64(w)})
			}
		}
	}
	return &rep, nil
}

func hasWatts(list []BMCSensor) bool {
	for _, x := range list {
		if x.Type == "watt" {
			return true
		}
	}
	return false
}

// bcdVersion: 2.92 is told as 0x02 and 0x92; the top bit of the first says "being updated".
func bcdVersion(major, minor byte) string {
	const digits = "0123456789abcdef"
	m := major & 0x7f
	out := ""
	if m >= 100 {
		out += string(digits[m/100])
	}
	if m >= 10 {
		out += string(digits[m/10%10])
	}
	return out + string(digits[m%10]) + "." + string(digits[minor>>4]) + string(digits[minor&0x0f])
}

// ── Redfish ──

// A controller is slow to check a password: an iDRAC 8 takes a second or two over each. So it is checked once, for a
// session, and every question after that carries the session's token. A controller without sessions gets the password
// with each request, as before.
var redfishSessions = "/redfish/v1/SessionService/Sessions"

func (r *bmcReader) signIn() error {
	raw, _ := json.Marshal(map[string]string{"UserName": r.src.Username, "Password": r.secret.Password})
	req, err := http.NewRequest(http.MethodPost, r.web+redfishSessions, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	resp, err := r.client.Do(req)
	if err != nil {
		return r.unheard()
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, bmcMaxReply))
	token := resp.Header.Get("X-Auth-Token")
	switch {
	case resp.StatusCode/100 == 2 && token != "":
		r.token, r.tokenAt = token, resp.Header.Get("Location")
	default:
		// no sessions here, or none free, or the login is wrong: the password itself will tell which
		r.basicUntil = time.Now().Add(bmcRecords)
	}
	return nil
}

// signOut gives the session back: a controller has a handful of them for everybody.
func (r *bmcReader) signOut() {
	if r.token == "" {
		return
	}
	at := r.tokenAt
	if i := strings.Index(at, "/redfish/"); i > 0 {
		at = at[i:] // some give the whole address, and by a name only they know
	}
	if strings.HasPrefix(at, "/redfish/") {
		if req, err := http.NewRequest(http.MethodDelete, r.web+at, nil); err == nil {
			req.Header.Set("X-Auth-Token", r.token)
			if resp, err := r.client.Do(req); err == nil {
				resp.Body.Close()
			}
		}
	}
	r.token, r.tokenAt = "", ""
}

func (r *bmcReader) unheard() error {
	if r.changed {
		return r.problem()
	}
	return &sourceError{"no-answer", "no answer over HTTPS"}
}

// ask sends one request, signed in when `login` says so, and signs in again when the session has run out.
func (r *bmcReader) ask(method, path string, body []byte, login bool) (*http.Response, error) {
	for again := false; ; again = true {
		if login && r.token == "" && time.Now().After(r.basicUntil) {
			if err := r.signIn(); err != nil {
				return nil, err
			}
		}
		req, err := http.NewRequest(method, r.web+path, bytes.NewReader(body))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", "application/json")
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		session := login && r.token != ""
		if session {
			req.Header.Set("X-Auth-Token", r.token)
		} else if login {
			req.SetBasicAuth(r.src.Username, r.secret.Password)
		}
		resp, err := r.client.Do(req)
		if err != nil {
			return nil, r.unheard()
		}
		if session && !again && resp.StatusCode == http.StatusUnauthorized {
			resp.Body.Close()
			r.token, r.tokenAt = "", ""
			continue
		}
		return resp, nil
	}
}

// change sets something on the controller: the fans (fans.go) and the power (bmcpower.go), nothing else.
func (r *bmcReader) change(method, path string, body any, denied string) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	resp, err := r.ask(method, path, raw, true)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, bmcMaxReply))
	switch {
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return &sourceError{"no-rights", denied}
	case resp.StatusCode/100 != 2:
		return &sourceError{"error", fmt.Sprintf("the controller did not take it (HTTP %d)", resp.StatusCode)}
	}
	return nil
}

// get asks for one resource; found is false when this firmware does not have it.
func (r *bmcReader) get(path string, login bool, into any) (found bool, err error) {
	resp, err := r.ask(http.MethodGet, path, nil, login)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusUnauthorized:
		return false, &sourceError{"wrong-login", "the controller does not accept this user and password"}
	case resp.StatusCode == http.StatusForbidden:
		return false, &sourceError{"no-rights", "the controller does not let this user look at it"}
	case resp.StatusCode/100 != 2:
		return false, nil
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, bmcMaxReply))
	if err != nil {
		return false, &sourceError{"no-answer", "the answer broke off"}
	}
	return json.Unmarshal(body, into) == nil, nil
}

// hasRedfish asks for the one page every Redfish shows without a login.
func (r *bmcReader) hasRedfish() (bool, error) {
	if r.redfish {
		return true, nil
	}
	var root struct{ RedfishVersion string }
	found, err := r.get("/redfish/v1/", false, &root)
	if r.changed {
		return false, err
	}
	r.redfish = err == nil && found && root.RedfishVersion != ""
	return r.redfish, nil
}

type redfishStatus struct{ Health, State string }

func (s redfishStatus) code() int {
	switch s.Health {
	case "Critical":
		return 2
	case "Warning":
		return 1
	}
	return 0
}

func (r *bmcReader) readRedfish(now time.Time) (*BMCReport, error) {
	rep := &BMCReport{Via: "redfish", Sensors: []BMCSensor{}}
	var chassis redfishCollection
	path, sys, err := r.system()
	if err != nil {
		return nil, err
	}
	rep.Vendor, rep.Model, rep.Serial = strings.TrimSpace(sys.Manufacturer), strings.TrimSpace(sys.Model), strings.TrimSpace(sys.SerialNumber)
	if strings.HasPrefix(rep.Vendor, "Dell") && sys.SKU != "" {
		rep.Serial = strings.TrimSpace(sys.SKU) // the service tag, which is what the firmware calls the serial
	}
	if sys.PowerState != "" {
		on := sys.PowerState == "On"
		rep.Power = &on
	}
	if r.rest.Load() {
		// kept in reserve: that it answers, lets in and says whether the server is on is all there is to know
		r.signOut()
		return rep, nil
	}
	if _, err := r.get("/redfish/v1/Chassis", true, &chassis); err != nil {
		return nil, err
	}
	supplies := []Part{}
	add := func(name, kind string, v *float64, st redfishStatus) {
		if v != nil && !math.IsNaN(*v) && st.State != "Absent" && len(rep.Sensors) < 512 {
			rep.Sensors = append(rep.Sensors, BMCSensor{ID: len(rep.Sensors) + 1, Name: strings.TrimSpace(name), Type: kind, Value: *v, State: st.code()})
		}
	}
	for i, m := range chassis.Members {
		if i >= 8 {
			break
		}
		var th struct {
			Temperatures []struct {
				Name           string
				ReadingCelsius *float64
				Status         redfishStatus
			}
			Fans []struct {
				Name, FanName, ReadingUnits string
				Reading                     *float64
				Status                      redfishStatus
			}
		}
		if _, err := r.get(strings.TrimSuffix(m.ID, "/")+"/Thermal", true, &th); err != nil {
			return nil, err
		}
		for _, x := range th.Temperatures {
			// 0 is what an unread sensor says here
			if x.ReadingCelsius != nil && *x.ReadingCelsius != 0 {
				add(x.Name, "temp", x.ReadingCelsius, x.Status)
			}
		}
		for _, x := range th.Fans {
			if x.Name == "" {
				x.Name = x.FanName
			}
			if x.ReadingUnits == "RPM" { // an iLO gives a percentage, which is not a speed
				add(x.Name, "fan", x.Reading, x.Status)
			}
		}
		var pw struct {
			PowerControl []struct {
				PowerConsumedWatts *float64
			}
			PowerSupplies []struct {
				redfishPart
				LineInputVoltage, PowerInputWatts, LastPowerOutputWatts *float64
			}
		}
		if _, err := r.get(strings.TrimSuffix(m.ID, "/")+"/Power", true, &pw); err != nil {
			return nil, err
		}
		if len(pw.PowerControl) > 0 {
			add("Total Power", "watt", pw.PowerControl[0].PowerConsumedWatts, redfishStatus{})
		}
		for n, p := range pw.PowerSupplies {
			if x, ok := p.part("psu"); ok {
				supplies = append(supplies, x)
			}
			w := p.PowerInputWatts
			if w == nil {
				w = p.LastPowerOutputWatts
			}
			if p.LineInputVoltage == nil || *p.LineInputVoltage <= 0 {
				continue
			}
			name := "PS" + string(rune('1'+min(n, 8)))
			add(name+" Voltage", "volt", p.LineInputVoltage, p.Status)
			if w != nil {
				amps := math.Round(*w / *p.LineInputVoltage * 100) / 100
				add(name+" Current", "amp", &amps, p.Status)
			}
		}
	}
	rep.Disks = r.disks(path, now)
	rep.Parts = append(append([]Part{}, r.parts(path, now)...), supplies...)
	return rep, nil
}
