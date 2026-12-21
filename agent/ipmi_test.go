package main

import (
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Sensor records of a PowerEdge R610 as its iDRAC6 gives them, and what ipmitool made of the same raw bytes.
var r610Records = []string{
	"010051012f20000103011cff010180028032180000010000010280c2300007b2c58bff00ffdad500858a0101000000c454656d70",
	"070051013720000e07017fe80101853285321b1b00010000010280c230000797c58bff00ffafaa0083880101000000cc416d6269656e742054656d70",
	"260051013920003007017fd40401042004000200001200007802000230000754c58bff00ffffff0010130505000000ce46414e204d4f442031412052504d",
	"74005101322000940a0167c00301000000000000000500000400000000e003000000ff000000000000000000000064c743757272656e74",
	"75005101322000950a0267c00301000000000000000500000400000000e003000000ff000000000000000000000064c743757272656e74",
	"76005101322000960a0167c002010000000000000004000002000000000003000000ff000000000000000000000000c7566f6c74616765",
	"7800510137200098070177e8030180028002180800060000070000000000032f302cfe00008a830000000000000000cc53797374656d204c6576656c",
}

func TestSensorRecordsBecomeReadings(t *testing.T) {
	raw := map[byte][]byte{0x01: {0x38, 0x00, 0xc0}, 0x0e: {0x96, 0xc0, 0xc0}, 0x30: {0x46, 0xc0, 0xc0}, 0x94: {0x0c, 0xc0, 0xc0},
		0x95: {0x0c, 0xc0, 0xc1}, 0x96: {0x75, 0xc0, 0xc0}, 0x98: {0x1d, 0xc0, 0xd0}}
	want := map[string]string{"Ambient Temp": "temp 22 0", "FAN MOD 1A RPM": "fan 8400 0", "PS1 Current": "amp 0.48 0",
		"PS2 Current": "amp 0.48 1", "PS1 Voltage": "volt 234 0", "System Level": "watt 203 2"}
	for _, h := range r610Records {
		rec, _ := hex.DecodeString(h)
		s := parseSensor(rec)
		if s == nil {
			t.Fatalf("not read: %s", h)
		}
		v, ok := s.reading(raw[s.number])
		if s.number == 1 {
			if ok || s.name != "CPU1 Temp" {
				t.Errorf("a sensor that is switched off read as %+v", v)
			}
			continue
		}
		if got := fmt.Sprintf("%s %v %d", v.Type, v.Value, v.State); !ok || got != want[v.Name] {
			t.Errorf("%s: %s, want %s", v.Name, got, want[v.Name])
		}
		delete(want, v.Name)
	}
	if len(want) > 0 {
		t.Errorf("never seen: %v", want)
	}
}

// A controller of today: read over Redfish, with the login going out only after it has shown what it is.
func TestControllerIsReadOverRedfish(t *testing.T) {
	early := false
	pages := map[string]string{
		"/redfish/v1/":                  `{"RedfishVersion":"1.6.0"}`,
		"/redfish/v1/Systems":           `{"Members":[{"@odata.id":"/redfish/v1/Systems/1"}]}`,
		"/redfish/v1/Systems/1":         `{"Manufacturer":"Dell Inc.","Model":"PowerEdge R740","SerialNumber":"CN70000000","SKU":"ABC1234","PowerState":"On"}`,
		"/redfish/v1/Chassis":           `{"Members":[{"@odata.id":"/redfish/v1/Chassis/1"},{"@odata.id":"/redfish/v1/Chassis/2"}]}`,
		"/redfish/v1/Chassis/1/Thermal": `{"Temperatures":[{"Name":"Inlet Temp","ReadingCelsius":21,"Status":{"Health":"OK"}},{"Name":"CPU2 Temp","ReadingCelsius":0}],"Fans":[{"FanName":"Fan1A","Reading":5400,"ReadingUnits":"RPM","Status":{"Health":"Warning"}},{"Name":"Fan 2","Reading":30,"ReadingUnits":"Percent"}]}`,
		"/redfish/v1/Chassis/1/Power":   `{"PowerControl":[{"PowerConsumedWatts":180}],"PowerSupplies":[{"LineInputVoltage":230,"PowerInputWatts":92}]}`,
	}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, sent := r.BasicAuth()
		early = early || sent && r.URL.Path == "/redfish/v1/"
		if r.URL.Path != "/redfish/v1/" && (user != "reader" || pass != "right") {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if body, ok := pages[r.URL.Path]; ok {
			_, _ = w.Write([]byte(body))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()
	ask := func(cfg *Config, password string) *SourceResult {
		return newBMCReader(cfg, Source{ID: "b1", Kind: "bmc", Address: strings.TrimPrefix(srv.URL, "https://"), Username: "reader", Rev: 1},
			&sourceSecret{Password: password}).read(time.Now())
	}
	res := ask(testConfig(t), "right")
	if res.Status != "ok" || res.Fingerprint == "" || res.BMC.Serial != "ABC1234" || !*res.BMC.Power || early {
		t.Fatalf("%+v %+v early=%v", res, res.BMC, early)
	}
	got := ""
	for _, s := range res.BMC.Sensors {
		got += fmt.Sprintf("%s=%v/%d ", s.Name, s.Value, s.State)
	}
	if want := "Inlet Temp=21/0 Fan1A=5400/1 Total Power=180/0 PS1 Voltage=230/0 PS1 Current=0.4/0 "; got != want {
		t.Errorf("%s, want %s", got, want)
	}
	if bad := ask(testConfig(t), "wrong"); bad.Status != "wrong-login" || bad.BMC != nil {
		t.Errorf("%+v", bad)
	}
	// another certificate than the one it showed first: no login goes out, and no other way in is tried
	cfg := testConfig(t)
	_ = writePin(cfg, Source{ID: "b1", Rev: 1}, "00:11")
	if other := ask(cfg, "right"); other.Status != "cert-changed" {
		t.Errorf("%+v", other)
	}
}
