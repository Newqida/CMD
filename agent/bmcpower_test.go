package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestControllerSessionReserveAndPower(t *testing.T) {
	var logins, passwords, thermals, outs int
	var reset, token string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		say := func(v any) { _ = json.NewEncoder(w).Encode(v) }
		if q.URL.Path == "/redfish/v1/" {
			say(map[string]string{"RedfishVersion": "1.4.0"})
			return
		}
		if q.URL.Path == redfishSessions && q.Method == http.MethodPost {
			logins++
			token = strings.Repeat("t", logins)
			w.Header().Set("X-Auth-Token", token)
			w.Header().Set("Location", redfishSessions+"/1")
			w.WriteHeader(http.StatusCreated)
			return
		}
		if _, _, ok := q.BasicAuth(); ok {
			passwords++
		}
		if q.Header.Get("X-Auth-Token") != token || token == "" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch {
		case q.Method == http.MethodDelete:
			outs++
		case q.Method == http.MethodPost:
			var b struct{ ResetType string }
			_ = json.NewDecoder(q.Body).Decode(&b)
			reset = q.URL.Path + " " + b.ResetType
		case q.URL.Path == "/redfish/v1/Systems":
			say(map[string]any{"Members": []map[string]string{{"@odata.id": "/redfish/v1/Systems/1"}}})
		case q.URL.Path == "/redfish/v1/Systems/1":
			say(map[string]any{"Manufacturer": "Dell Inc.", "PowerState": "Off", "Actions": map[string]any{"#ComputerSystem.Reset": map[string]any{
				"target": "/redfish/v1/Systems/1/Actions/Reset", "ResetType@Redfish.AllowableValues": []string{"On", "PowerCycle"}}}})
		case q.URL.Path == "/redfish/v1/Chassis":
			say(map[string]any{"Members": []map[string]string{{"@odata.id": "/redfish/v1/Chassis/1"}}})
		case strings.HasSuffix(q.URL.Path, "/Thermal"):
			thermals++
			say(map[string]any{})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	cfg := &Config{ConfigFile: filepath.Join(t.TempDir(), "conf"), TokenFile: filepath.Join(t.TempDir(), "token")}
	r := newBMCReader(cfg, Source{ID: "b", Kind: "bmc", Address: strings.TrimPrefix(srv.URL, "https://"), Username: "u"}, &sourceSecret{Password: "p"})

	r.read(time.Now())
	res := r.read(time.Now())
	if res.Status != "ok" || logins != 1 || passwords != 0 || thermals != 2 {
		t.Fatalf("%+v: %d logins, %d passwords, %d thermals", res, logins, passwords, thermals)
	}
	token = "expired"
	if res := r.read(time.Now()); res.Status != "ok" || logins != 2 {
		t.Fatalf("a session that ran out: %+v, %d logins", res, logins)
	}
	r.setRest(true)
	if res := r.read(time.Now()); res.Status != "ok" || res.BMC.Power == nil || *res.BMC.Power || thermals != 3 || outs != 1 {
		t.Fatalf("in reserve: %+v, %d thermals, %d signed out", res.BMC, thermals, outs)
	}

	r.setPowerWish(&BMCPowerWish{ID: "1", Action: "on"})
	if res := r.read(time.Now()); res.Power == nil || res.Power.State != "done" || reset != "/redfish/v1/Systems/1/Actions/Reset On" {
		t.Fatalf("%+v %q", res.Power, reset)
	}
	reset = ""
	r.read(time.Now())
	if reset != "" {
		t.Fatal("the same asking was carried out twice")
	}
	r.setPowerWish(&BMCPowerWish{ID: "2", Action: "force"})
	if r.read(time.Now()); !strings.HasSuffix(reset, " PowerCycle") {
		t.Fatalf("the restart this controller knows: %q", reset)
	}
	if err := setAllowed(cfg, "bmc-power", []string{"off"}); err != nil {
		t.Fatal(err)
	}
	reset = ""
	r.setPowerWish(&BMCPowerWish{ID: "3", Action: "on"})
	if res := r.read(time.Now()); res.Power.State != "not-allowed" || reset != "" {
		t.Fatalf("%+v %q", res.Power, reset)
	}
}

func TestPausesGrowAndNeedWakes(t *testing.T) {
	if a, b, c := pauseAfter(1, false), pauseAfter(3, false), pauseAfter(30, false); a != sourceRetry || b != 4*sourceRetry || c != failedMost {
		t.Error(a, b, c)
	}
	if c := pauseAfter(30, true); c != restInterval {
		t.Error(c)
	}
	sl := &sourceSlot{reader: &bmcReader{}, next: time.Now().Add(time.Hour)}
	sl.wants(Source{Rest: true})
	if sl.next.IsZero() {
		t.Error("a controller in reserve is in no hurry")
	}
	sl.wants(Source{Rest: false})
	if !sl.next.IsZero() {
		t.Error("the server fell silent: its controller is needed now")
	}
	sl.next = time.Now().Add(time.Hour)
	ask := Source{Power: &BMCPowerWish{ID: "x", Action: "on"}}
	if sl.wants(ask); !sl.next.IsZero() {
		t.Error("somebody waits for the server to be turned on")
	}
	sl.next = time.Now().Add(time.Hour)
	if sl.wants(ask); sl.next.IsZero() {
		t.Error("the same asking hurries once")
	}
}
