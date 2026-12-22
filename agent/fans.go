package main

// Fan speed, set through a server's management controller. The one thing a collector may change at a source, and so the
// conditions are many:
//
//   - the switch of that very server is on in CMD (Setup → Modules, admins only). It is off until somebody turns it on;
//   - the administrator of THIS machine did not forbid it (`cmd-agent fans off`, allow.go);
//   - never below 20 %, whatever is asked.
//
// Whether a server can do it at all is found out beforehand, without touching a fan (ability), and told to the hub:
// CMD offers the switch only where it will work.
//
// "Automatic" is where everything falls back to: when the switch is turned off, when a temperature sensor leaves its
// normal range, when the hub has not been heard for five minutes, when this program stops or the source is removed. What
// it cannot undo is this machine dying with the fans held: then the controller keeps the last speed until somebody sets
// it back or the controller restarts.
//
// How it is done differs by maker, and only what is known to be right is tried:
//
//	Dell 11G–13G, iDRAC 9 up to 3.30   IPMI raw 0x30 0x30: the exact speed
//	Dell iDRAC 9 from 3.34             raw is shut; the lowest speed is a setting of the controller (Redfish)
//	Supermicro X10 and newer           IPMI raw 0x30 0x45 / 0x30 0x70 0x66: the exact speed
//	HPE iLO 5, 6                       the lowest speed is a setting of the controller (Redfish)
//	everything else                    said to be unsupported, and left alone

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	fansMin      = 20
	fansAgain    = time.Minute     // a controller that restarted has forgotten: said again this often
	fansHubGone  = 5 * time.Minute // without the hub nobody can turn it back: automatic
	fansTooHot   = 90              // °C, for a sensor whose controller gives no thresholds
	fansSetting  = "CMD_AGENT_FANS"
	dellSettings = "/redfish/v1/Managers/System.Embedded.1/Attributes"
	dellFloor    = "ThermalSettings.1.MinimumFanSpeed"
	dellFloorMin = "ThermalSettings.1.MFSMinimumLimit"
	dellOwn      = 255 // "as the controller sees fit"
	hpeThermal   = "/redfish/v1/Chassis/1/Thermal"
)

// FanWish is what the hub asks for. Percent 0 is automatic; Set tells one asking from the next.
type FanWish struct {
	Percent int   `json:"percent"`
	Set     int64 `json:"set"`
	// the hub last heard that they are held: a program that was killed may have left them so
	Held bool `json:"held"`
}

// FanReport is what came of it. State: auto / manual / hot / not-allowed / unsupported / refused / error, and ready —
// nobody asked for anything, and it would work.
type FanReport struct {
	State   string `json:"state"`
	Percent int    `json:"percent,omitempty"`
	// the controller still raises the speed by itself: the figure is the lowest it goes
	Floor  bool   `json:"floor,omitempty"`
	Detail string `json:"detail,omitempty"`
}

type fanDriver interface {
	set(percent int) error
	auto() error
	floor() bool
	// can it be done here; changes nothing
	probe() error
}

var errFansUnsupported = errors.New("this controller has no known way to set the fans")

type fanKeeper struct {
	wish    *FanWish
	driver  fanDriver
	held    int       // the speed the fans are held at, 0 — automatic
	at      time.Time // of the last attempt
	tried   int64     // …and which asking it was for
	last    FanReport
	hot     int64 // the asking that ended in heat: not carried out again
	hotWhat string
	freed   bool // automatic was said at least once by this process
	missed  int  // rounds in a row without readings

	able   *FanReport // what probe said last
	ableAt time.Time
}

func (r *bmcReader) setFanWish(w *FanWish) { r.fanWish.Store(w) }

// tendFans carries out what is asked, once the round has been read. rep is nil when the controller did not answer.
func (r *bmcReader) tendFans(rep *BMCReport, now time.Time) *FanReport {
	k := &r.fans
	k.wish = r.fanWish.Load()
	if rep == nil {
		// blind for three rounds with the fans held is not a state to leave a server in
		if k.missed++; k.missed >= 3 && k.held > 0 {
			_ = r.freeFans(now)
		}
		return nil
	}
	k.missed = 0
	if k.wish == nil {
		if k.held > 0 {
			_ = r.freeFans(now)
		}
		return r.fanAbility(rep, now)
	}
	if k.driver == nil {
		k.driver = r.fanDriver(rep)
	}
	if !allowedHere(r.cfg, fansSetting) {
		if k.held > 0 {
			_ = r.freeFans(now)
		}
		return &FanReport{State: "not-allowed"}
	}
	if k.driver == nil {
		return &FanReport{State: "unsupported", Detail: strings.TrimSpace(rep.Vendor + " " + rep.Model)}
	}
	due := now.Sub(k.at) >= fansAgain || k.tried != k.wish.Set
	k.tried = k.wish.Set
	if k.wish.Percent <= 0 {
		if k.held > 0 || k.wish.Held && !k.freed {
			if !due && k.last.State != "manual" && k.last.State != "" {
				return &k.last
			}
			return r.said(r.freeFans(now), FanReport{State: "auto"})
		}
		return &FanReport{State: "auto"}
	}
	want := min(max(k.wish.Percent, fansMin), 100)
	if what := tooHot(rep.Sensors); what != "" && !k.driver.floor() {
		k.hot, k.hotWhat = k.wish.Set, what
	}
	if k.hot == k.wish.Set && k.hotWhat != "" {
		if k.held > 0 {
			if err := r.freeFans(now); err != nil {
				return r.said(err, FanReport{})
			}
		}
		return &FanReport{State: "hot", Detail: k.hotWhat}
	}
	if k.held == want && !due || k.last.State != "manual" && k.last.State != "auto" && k.last.State != "" && !due {
		return &k.last
	}
	k.at = now
	err := k.driver.set(want)
	if err == nil {
		k.held, k.freed = want, false
	}
	return r.said(err, FanReport{State: "manual", Percent: want, Floor: k.driver.floor()})
}

// fanAbility answers "would it work", once in a while: a login that has just been made an administrator is noticed.
func (r *bmcReader) fanAbility(rep *BMCReport, now time.Time) *FanReport {
	k := &r.fans
	if k.driver == nil {
		k.driver = r.fanDriver(rep)
	}
	switch {
	case !allowedHere(r.cfg, fansSetting):
		return &FanReport{State: "not-allowed"}
	case k.driver == nil:
		return &FanReport{State: "unsupported", Detail: strings.TrimSpace(rep.Vendor + " " + rep.Model)}
	}
	again := time.Hour
	if k.able != nil && k.able.State != "ready" {
		again = 5 * time.Minute
	}
	if k.able == nil || now.Sub(k.ableAt) >= again {
		last := k.last
		k.able = r.said(k.driver.probe(), FanReport{State: "ready"})
		k.able.Floor = k.able.State == "ready" && k.driver.floor()
		k.last, k.ableAt = last, now
	}
	return k.able
}

func (r *bmcReader) said(err error, good FanReport) *FanReport {
	var no *ipmiRefusal
	var known *sourceError
	switch {
	case err == nil:
		r.fans.last = good
	case errors.As(err, &no):
		r.fans.last = FanReport{State: "refused", Detail: err.Error()}
	case errors.Is(err, errFansUnsupported):
		r.fans.last = FanReport{State: "unsupported", Detail: r.about.Model}
	case errors.As(err, &known):
		r.fans.last = FanReport{State: "error", Detail: known.detail}
	default:
		r.fans.last = FanReport{State: "error", Detail: err.Error()}
	}
	out := r.fans.last
	return &out
}

// freeFans gives the fans back to the controller.
func (r *bmcReader) freeFans(now time.Time) error {
	k := &r.fans
	k.at = now
	if k.driver == nil {
		return nil
	}
	err := k.driver.auto()
	if err == nil {
		k.held, k.freed = 0, true
	}
	return err
}

func tooHot(list []BMCSensor) string {
	for _, s := range list {
		if s.Type == "temp" && (s.State > 0 && s.Value > 40 || s.Value >= fansTooHot) {
			return fmt.Sprintf("%s %g °C", s.Name, s.Value)
		}
	}
	return ""
}

func isDell(vendor string) bool { return strings.Contains(strings.ToLower(vendor), "dell") }

func (r *bmcReader) fanDriver(rep *BMCReport) fanDriver {
	v := strings.ToLower(rep.Vendor)
	switch {
	case isDell(v):
		d := &dellDriver{raw: &dellRawDriver{r}}
		if rep.Via == "redfish" {
			d.setting = &dellFloorDriver{r: r}
		}
		return d
	case strings.Contains(v, "supermicro"):
		return &supermicroDriver{r: r}
	case rep.Via == "redfish" && (strings.HasPrefix(v, "hp") || strings.Contains(v, "hewlett")):
		return &hpeFloorDriver{r: r}
	}
	return nil
}

// ipmiAct opens a session that may change things, for these few requests only: the one the sensors are read in cannot.
func (r *bmcReader) ipmiAct(asks ...[]byte) ([]byte, error) {
	s, err := r.dial(ipmiAdmin)
	var known *sourceError
	if errors.As(err, &known) && known.status == "no-rights" {
		return nil, &sourceError{"no-rights", "this user is no administrator of the controller"}
	}
	if err != nil {
		return nil, err
	}
	defer s.close()
	// from inside the server there is no session and no level to raise: root is asking
	if _, err := s.ask(0x06, 0x3b, ipmiAdmin); err != nil && !r.local {
		return nil, &sourceError{"no-rights", "this user is no administrator of the controller"}
	}
	var out []byte
	for _, a := range asks {
		if out, err = s.ask(a[0], a[1], a[2:]...); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// ── Dell: the raw commands first; an iDRAC 9 that has shut them, or does not speak IPMI, has the setting ──

type dellDriver struct {
	raw, setting fanDriver
	rawWorks     bool // …and is kept to: one missed answer is no reason to change the way
	useSetting   bool
}

func (d *dellDriver) floor() bool { return d.useSetting }
func (d *dellDriver) do(f func(fanDriver) error) error {
	if d.useSetting {
		return f(d.setting)
	}
	err := f(d.raw)
	if err == nil {
		d.rawWorks = true
		return nil
	}
	if d.rawWorks || d.setting == nil {
		return err
	}
	switch other := f(d.setting); {
	case other == nil:
		d.useSetting = true
		return nil
	case errors.Is(other, errFansUnsupported):
		return err
	default:
		return other
	}
}
func (d *dellDriver) probe() error {
	// a controller that has the setting is an iDRAC 9: whether it still takes the raw commands shows when they are used
	if d.setting != nil && d.setting.probe() == nil {
		if d.raw.probe() != nil {
			d.useSetting = true
		}
		return nil
	}
	return d.raw.probe()
}
func (d *dellDriver) set(p int) error { return d.do(func(x fanDriver) error { return x.set(p) }) }
func (d *dellDriver) auto() error     { return d.do(func(x fanDriver) error { return x.auto() }) }

type dellRawDriver struct{ r *bmcReader }

func (d *dellRawDriver) floor() bool { return false }
func (d *dellRawDriver) probe() error {
	_, err := d.r.ipmiAct() // being let in as an administrator is all that can be asked without setting anything
	return err
}
func (d *dellRawDriver) set(p int) error {
	_, err := d.r.ipmiAct([]byte{0x30, 0x30, 0x01, 0x00}, []byte{0x30, 0x30, 0x02, 0xff, byte(p)})
	return err
}
func (d *dellRawDriver) auto() error {
	_, err := d.r.ipmiAct([]byte{0x30, 0x30, 0x01, 0x01})
	return err
}

// ── Supermicro X10 and newer: its "full speed" mode is the one in which a set duty stays ──

type supermicroDriver struct {
	r      *bmcReader
	before int // the mode it was in: 0 standard, 2 optimal, 4 heavy IO; -1 not known
	asked  bool
}

func (d *supermicroDriver) floor() bool { return false }
func (d *supermicroDriver) probe() error {
	_, err := d.r.ipmiAct([]byte{0x30, 0x45, 0x00}) // which mode it is in
	return err
}
func (d *supermicroDriver) set(p int) error {
	if !d.asked {
		m, err := d.r.ipmiAct([]byte{0x30, 0x45, 0x00})
		if err != nil {
			return err
		}
		if d.asked, d.before = true, -1; len(m) > 0 && m[0] != 1 {
			d.before = int(m[0])
		}
	}
	_, err := d.r.ipmiAct([]byte{0x30, 0x45, 0x01, 0x01},
		[]byte{0x30, 0x70, 0x66, 0x01, 0x00, byte(p)}, []byte{0x30, 0x70, 0x66, 0x01, 0x01, byte(p)})
	return err
}
func (d *supermicroDriver) auto() error {
	mode := byte(2)
	if d.asked && d.before >= 0 {
		mode = byte(d.before)
	} else if m, err := d.r.ipmiAct([]byte{0x30, 0x45, 0x00}); err != nil {
		return err
	} else if len(m) > 0 && m[0] != 1 {
		return nil // it is in a mode of its own already
	}
	_, err := d.r.ipmiAct([]byte{0x30, 0x45, 0x01, mode})
	return err
}

// ── iDRAC 9 of today ──

type dellFloorDriver struct {
	r      *bmcReader
	before int
}

func (d *dellFloorDriver) floor() bool { return true }
func (d *dellFloorDriver) probe() error {
	_, _, err := d.read()
	return err
}

func (d *dellFloorDriver) read() (own, least int, err error) {
	var a struct{ Attributes map[string]any }
	found, err := d.r.get(dellSettings, true, &a)
	if err != nil {
		return 0, 0, err
	}
	number := func(k string) (int, bool) {
		n, err := strconv.Atoi(fmt.Sprint(a.Attributes[k]))
		return n, err == nil
	}
	own, ok := number(dellFloor)
	if !found || !ok {
		return 0, 0, errFansUnsupported
	}
	least, _ = number(dellFloorMin)
	return own, least, nil
}

func (d *dellFloorDriver) write(v int) error {
	return d.r.patch(dellSettings, map[string]any{"Attributes": map[string]any{dellFloor: v}})
}

func (d *dellFloorDriver) set(p int) error {
	own, least, err := d.read()
	if err != nil {
		return err
	}
	if p = max(p, least); own == p {
		return nil
	}
	if d.before == 0 {
		d.before = own
	}
	return d.write(p)
}

func (d *dellFloorDriver) auto() error {
	back := dellOwn
	if d.before > 0 {
		back = d.before
	}
	own, _, err := d.read()
	if err != nil || own == back {
		return err
	}
	return d.write(back)
}

// ── iLO 5 and 6 ──

type hpeFloorDriver struct {
	r      *bmcReader
	before *int
}

func (d *hpeFloorDriver) floor() bool { return true }
func (d *hpeFloorDriver) probe() error {
	_, err := d.read()
	return err
}

func (d *hpeFloorDriver) read() (int, error) {
	var th struct {
		Oem struct {
			Hpe struct{ FanPercentMinimum *int }
		}
	}
	found, err := d.r.get(hpeThermal, true, &th)
	if err != nil {
		return 0, err
	}
	if !found || th.Oem.Hpe.FanPercentMinimum == nil {
		return 0, errFansUnsupported // an iLO 4, or a firmware without the setting
	}
	return *th.Oem.Hpe.FanPercentMinimum, nil
}

func (d *hpeFloorDriver) write(p int) error {
	own, err := d.read()
	if err != nil || own == p {
		return err
	}
	if d.before == nil {
		d.before = &own
	}
	return d.r.patch(hpeThermal, map[string]any{"Oem": map[string]any{"Hpe": map[string]any{"FanPercentMinimum": p}}})
}

func (d *hpeFloorDriver) set(p int) error { return d.write(p) }
func (d *hpeFloorDriver) auto() error {
	if d.before != nil {
		return d.write(*d.before)
	}
	return d.write(0)
}

// patch changes one setting. Used by the fans alone.
func (r *bmcReader) patch(path string, body any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPatch, r.web+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.SetBasicAuth(r.src.Username, r.secret.Password)
	resp, err := r.client.Do(req)
	if err != nil {
		if r.changed {
			return r.problem()
		}
		return &sourceError{"no-answer", "no answer over HTTPS"}
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, bmcMaxReply))
	switch {
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return &sourceError{"no-rights", "this user may not change the controller's settings"}
	case resp.StatusCode/100 != 2:
		return &sourceError{"error", fmt.Sprintf("the controller did not take the setting (HTTP %d)", resp.StatusCode)}
	}
	return nil
}
