package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fakeFans struct {
	did []string
	err error
}

func (f *fakeFans) floor() bool  { return false }
func (f *fakeFans) probe() error { return f.err }
func (f *fakeFans) set(p int) error {
	f.did = append(f.did, fmt.Sprint(p))
	return f.err
}
func (f *fakeFans) auto() error {
	f.did = append(f.did, "auto")
	return f.err
}

func fansReader(t *testing.T, allowed string) (*bmcReader, *fakeFans) {
	t.Helper()
	cfg := testConfig(t)
	cfg.ConfigFile = filepath.Join(t.TempDir(), "conf")
	if err := os.WriteFile(cfg.ConfigFile, []byte("CMD_HUB_URL=https://hub\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if allowed != "" {
		if err := setAllowed(cfg, "fans", []string{allowed}); err != nil {
			t.Fatal(err)
		}
	}
	r := newBMCReader(cfg, Source{ID: "b1", Kind: "bmc", Address: "127.0.0.1"}, &sourceSecret{})
	f := &fakeFans{}
	r.fans.driver = f
	return r, f
}

func TestFansAreHeldAndGivenBack(t *testing.T) {
	r, f := fansReader(t, "on")
	now := time.Now()
	good := &BMCReport{Vendor: "DELL", Sensors: []BMCSensor{{Name: "Ambient", Type: "temp", Value: 24}}}
	step := func(rep *BMCReport, after time.Duration) string {
		now = now.Add(after)
		if got := r.tendFans(rep, now); got != nil {
			return fmt.Sprintf("%s %d", got.State, got.Percent)
		}
		return "-"
	}
	expect := func(what, got, want, did string) {
		t.Helper()
		if d := strings.Join(f.did, ","); got != want || d != did {
			t.Errorf("%s: %q %q, want %q %q", what, got, d, want, did)
		}
		f.did = nil
	}
	expect("nobody asked", step(good, 0), "ready 0", "")
	r.setFanWish(&FanWish{Set: 1})
	expect("switched on", step(good, time.Second), "auto 0", "")
	r.setFanWish(&FanWish{Set: 1, Held: true})
	expect("left held by a killed program", step(good, time.Second), "auto 0", "auto")
	r.setFanWish(&FanWish{Set: 2, Percent: 5})
	expect("never below the least", step(good, time.Second), "manual 20", "20")
	expect("not said every round", step(good, 5*time.Second), "manual 20", "")
	expect("but said again", step(good, time.Minute), "manual 20", "20")
	warm := &BMCReport{Sensors: []BMCSensor{{Name: "CPU", Type: "temp", Value: 83, State: 1}}}
	expect("too hot", step(warm, 5*time.Second), "hot 0", "auto")
	expect("and not again by itself", step(good, 2*time.Minute), "hot 0", "")
	r.setFanWish(&FanWish{Set: 3, Percent: 60})
	expect("until asked anew", step(good, time.Second), "manual 60", "60")
	expect("one missed answer", step(nil, 5*time.Second), "-", "")
	step(nil, 5*time.Second)
	expect("blind", step(nil, 5*time.Second), "-", "auto")
	expect("seeing again", step(good, 5*time.Minute), "manual 60", "60")
	r.setFanWish(nil)
	expect("the hub is gone, or the switch is off", step(good, 5*time.Second), "ready 0", "auto")
	r.setFanWish(&FanWish{Set: 4, Percent: 50})
	step(good, time.Second)
	f.did = nil
	r.close()
	expect("the program ends", "", "", "auto")

	f.err = &ipmiRefusal{0xd4}
	r.setFanWish(&FanWish{Set: 5, Percent: 50})
	expect("a controller that will not", step(good, time.Second), "refused 0", "50")
	expect("is not asked every round", step(good, 5*time.Second), "refused 0", "")
}

func TestFansNeedTheOwnersWord(t *testing.T) {
	// nothing said on the machine is a yes: the switch is in CMD
	if r, f := fansReader(t, ""); true {
		r.setFanWish(&FanWish{Set: 1, Percent: 50})
		if got := r.tendFans(&BMCReport{Vendor: "DELL"}, time.Now()); got.State != "manual" || strings.Join(f.did, ",") != "50" {
			t.Errorf("%+v %v", got, f.did)
		}
	}
	r, f := fansReader(t, "off")
	good := &BMCReport{Vendor: "DELL"}
	r.setFanWish(&FanWish{Set: 1, Percent: 50})
	if got := r.tendFans(good, time.Now()); got.State != "not-allowed" || len(f.did) > 0 {
		t.Errorf("%+v %v", got, f.did)
	}
	// the command counts at once, and leaves the rest of the settings as they were
	for _, word := range []string{"on", "off", "on"} {
		if err := setAllowed(r.cfg, "fans", []string{word}); err != nil || allowedHere(r.cfg, fansSetting) != (word == "on") {
			t.Fatalf("%s: %v", word, err)
		}
	}
	raw, _ := os.ReadFile(r.cfg.ConfigFile)
	if !strings.HasPrefix(string(raw), "CMD_HUB_URL=https://hub\n") || strings.Count(string(raw), "CMD_AGENT_FANS=") != 1 {
		t.Errorf("%s", raw)
	}
	if got := r.tendFans(good, time.Now()); got.State != "manual" {
		t.Errorf("%+v", got)
	}
	if setAllowed(r.cfg, "fans", []string{"maybe"}) == nil {
		t.Error("neither on nor off")
	}
}

// The controllers of today: a lowest speed kept as a setting, put back as it was; and the disks they tell of.
func TestSettingsAndDisksOverRedfish(t *testing.T) {
	dell, hpe := 255, 0
	pages := map[string]string{
		"/redfish/v1/Systems/1/Storage":   `{"Members":[{"@odata.id":"/redfish/v1/Systems/1/Storage/R"}]}`,
		"/redfish/v1/Systems/1/Storage/R": `{"Name":"PERC H740P Mini","StorageControllers":[{"Model":"PERC H740P Mini"}],"Drives":[{"@odata.id":"/d/1"},{"@odata.id":"/d/2"}]}`,
		"/d/1":                            `{"Id":"Disk.Bay.4:Enclosure.Internal.0-1:RAID.Integrated.1-1","Model":"MZ7KH","SerialNumber":"S1 ","CapacityBytes":480103981056,"MediaType":"SSD","Protocol":"SATA","PredictedMediaLifeLeftPercent":91,"Status":{"Health":"OK"}}`,
		"/d/2":                            `{"Id":"Disk.Bay.5:Enclosure.Internal.0-1:RAID.Integrated.1-1","Model":"ST","SerialNumber":"S2","MediaType":"HDD","Protocol":"SAS","PredictedMediaLifeLeftPercent":null,"FailurePredicted":true,"RotationSpeedRPM":10000,"Status":{"Health":"Warning"}}`,
		"/redfish/v1/Systems/1/SmartStorage/ArrayControllers":    `{"Members":[{"@odata.id":"/redfish/v1/Systems/1/SmartStorage/ArrayControllers/0/"}]}`,
		"/redfish/v1/Systems/1/SmartStorage/ArrayControllers/0/": `{"Model":"HPE Smart Array P408i-a","Links":{"PhysicalDrives":{"@odata.id":"/h"}},"links":{"PhysicalDrives":{"href":"/h"}}}`,
		"/h":   `{"Members":[{"@odata.id":"/h/0"}]}`,
		"/h/0": `{"Location":"1I:3:2","Model":"EG","SerialNumber":"H1","CapacityMiB":286102,"CurrentTemperatureCelsius":34,"PowerOnHours":100,"MediaType":"HDD","InterfaceType":"SAS","RotationalSpeedRpm":10000,"Status":{"Health":"OK"}}`,
	}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Method == http.MethodPatch {
			var b struct {
				Attributes map[string]int
				Oem        struct {
					Hpe struct{ FanPercentMinimum int }
				}
			}
			_ = json.NewDecoder(q.Body).Decode(&b)
			if q.URL.Path == dellSettings {
				dell = b.Attributes[dellFloor]
			} else {
				hpe = b.Oem.Hpe.FanPercentMinimum
			}
			return
		}
		switch q.URL.Path {
		case dellSettings:
			fmt.Fprintf(w, `{"Attributes":{"ThermalSettings.1.MinimumFanSpeed":%d,"ThermalSettings.1.MFSMinimumLimit":24}}`, dell)
		case hpeThermal:
			fmt.Fprintf(w, `{"Oem":{"Hpe":{"FanPercentMinimum":%d}}}`, hpe)
		default:
			if body, ok := pages[q.URL.Path]; ok {
				_, _ = w.Write([]byte(body))
				return
			}
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	r := newBMCReader(testConfig(t), Source{ID: "b2", Kind: "bmc", Address: strings.TrimPrefix(srv.URL, "https://"), Rev: 1}, &sourceSecret{})

	raw := &fakeFans{err: &ipmiRefusal{0xd4}}
	d := &dellDriver{raw: raw, setting: &dellFloorDriver{r: r}}
	if err := d.set(20); err != nil || dell != 24 || !d.floor() {
		t.Errorf("Dell: %v %d", err, dell)
	}
	if err := d.auto(); err != nil || dell != 255 || len(raw.did) != 1 {
		t.Errorf("Dell back: %v %d %v", err, dell, raw.did)
	}
	h := &hpeFloorDriver{r: r}
	if err := h.set(40); err != nil || hpe != 40 {
		t.Errorf("HPE: %v %d", err, hpe)
	}
	if err := h.auto(); err != nil || hpe != 0 {
		t.Errorf("HPE back: %v %d", err, hpe)
	}
	// raw that has worked is kept to
	k := &dellDriver{raw: &fakeFans{}, setting: &dellFloorDriver{r: r}}
	_ = k.set(30)
	k.raw.(*fakeFans).err = errors.New("no answer")
	if k.set(40) == nil || k.floor() || dell != 255 {
		t.Error("one missed answer changed the way")
	}

	got := ""
	for _, x := range r.disks("/redfish/v1/Systems/1", time.Now()) {
		life, temp := -1.0, -1.0
		if x.LifeLeft != nil {
			life = *x.LifeLeft
		}
		if x.TempC != nil {
			temp = *x.TempC
		}
		got += fmt.Sprintf("%s %d %s %s %s %g %g|", x.Serial, *x.Bay, x.Raid, x.Media, x.Health, life, temp)
	}
	if want := "H1 2 HPE Smart Array P408i-a hdd ok -1 34|S1 4 PERC H740P Mini ssd ok 91 -1|S2 5 PERC H740P Mini hdd fail -1 -1|"; got != want {
		t.Errorf("%s\nwant %s", got, want)
	}
}

// An iDRAC6 names the model and leaves the maker out: it is known by its number, or its fans are "unsupported".
func TestTheMakerIsKnownByItsNumber(t *testing.T) {
	id := func(n int) []byte {
		return []byte{0x20, 0x00, 0x02, 0x92, 0x02, 0xdf, byte(n), byte(n >> 8), byte(n >> 16), 0, 1}
	}
	for n, want := range map[int]string{674: "Dell Inc.", 10876: "Supermicro", 47488: "Supermicro", 47196: "HPE", 19046: "Lenovo", 5: ""} {
		if got := ipmiMaker(id(n)); got != want {
			t.Errorf("%d: %q, want %q", n, got, want)
		}
	}
	if ipmiMaker([]byte{0x20, 0, 2, 0x92}) != "" {
		t.Error("a short answer names nobody")
	}
	r := newBMCReader(testConfig(t), Source{ID: "b1", Kind: "bmc", Address: "127.0.0.1"}, &sourceSecret{})
	if d, ok := r.fanDriver(&BMCReport{Via: "ipmi", Model: "PowerEdge R610", Vendor: ipmiMaker(id(674))}).(*dellDriver); !ok || d.setting != nil {
		t.Error("an R610 is set by the raw commands")
	}
	if r.fanDriver(&BMCReport{Via: "ipmi", Model: "PowerEdge R610"}) != nil {
		t.Error("a maker nobody named is left alone")
	}
}
