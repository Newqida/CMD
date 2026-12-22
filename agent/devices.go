package main

// Boxes at the site that are not machines: a BMC that answers Redfish, and a switch, a UPS or a PDU that
// answers SNMP. Reading them needs no platform help — it is network and JSON — so this file is shared.
//
// What CMD wants from them is identity, not telemetry: what the box is, who made it, its serial. Metrics
// already have their own road (an exporter at the site, vmagent, remote-write), and a second one through the
// agent would be a worse copy of it.

import (
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const redfishTimeout = 15 * time.Second

// ReportedDevice is what the hub stores (app/src/lib/registry/deviceReport.ts). Every field but the address
// may be empty: a box says what it says.
type ReportedDevice struct {
	Kind        string `json:"kind"` // bmc / switch / ups / pdu / router / other
	Address     string `json:"address"`
	Name        string `json:"name"`
	Vendor      string `json:"vendor"`
	Model       string `json:"model"`
	Serial      string `json:"serial"`
	Firmware    string `json:"firmware"`
	Description string `json:"description"`
}

// ── Redfish ────────────────────────────────────────────────────────────────────────────────────────

type redfishCollection struct {
	Members []struct {
		ID string `json:"@odata.id"`
	} `json:"Members"`
}

type redfishSystem struct {
	Name            string `json:"Name"`
	Manufacturer    string `json:"Manufacturer"`
	Model           string `json:"Model"`
	SerialNumber    string `json:"SerialNumber"`
	SKU             string `json:"SKU"`
	BiosVersion     string `json:"BiosVersion"`
	PowerState      string `json:"PowerState"`
	HostName        string `json:"HostName"`
	FirmwareVersion string `json:"FirmwareVersion"`
	Actions         struct {
		Reset struct {
			Target string   `json:"target"`
			Types  []string `json:"ResetType@Redfish.AllowableValues"`
		} `json:"#ComputerSystem.Reset"`
	} `json:"Actions"`
}

// redfishDevice reads the first system a BMC lists. A BMC is the management side of a server, so what it
// answers describes that server: the chassis, its serial, which firmware it runs.
func redfishDevice(host, user, password string, insecure bool) (*ReportedDevice, error) {
	base := host
	if !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		base = "https://" + base
	}
	base = strings.TrimRight(base, "/")

	client := &http.Client{
		Timeout: redfishTimeout,
		// a BMC ships with a self-signed certificate it was born with; refusing it would mean refusing every
		// BMC in the world, so this follows CMD_BMC_INSECURE (by default the same as CMD_AGENT_INSECURE)
		Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: insecure}}, //nolint:gosec
	}

	var systems redfishCollection
	if err := redfishGet(client, base+"/redfish/v1/Systems", user, password, &systems); err != nil {
		return nil, err
	}
	if len(systems.Members) == 0 {
		return nil, fmt.Errorf("the BMC lists no system")
	}
	var sys redfishSystem
	if err := redfishGet(client, base+systems.Members[0].ID, user, password, &sys); err != nil {
		return nil, err
	}

	name := strings.TrimSpace(sys.HostName)
	if name == "" {
		name = strings.TrimSpace(sys.Name)
	}
	serial := strings.TrimSpace(sys.SerialNumber)
	if serial == "" {
		serial = strings.TrimSpace(sys.SKU) // some vendors put the service tag here and nowhere else
	}
	firmware := strings.TrimSpace(sys.BiosVersion)
	if firmware == "" {
		firmware = strings.TrimSpace(sys.FirmwareVersion)
	}
	description := strings.TrimSpace(sys.PowerState)
	if description != "" {
		description = "power " + strings.ToLower(description)
	}

	return &ReportedDevice{
		Kind:        "bmc",
		Address:     host,
		Name:        name,
		Vendor:      strings.TrimSpace(sys.Manufacturer),
		Model:       strings.TrimSpace(sys.Model),
		Serial:      serial,
		Firmware:    firmware,
		Description: description,
	}, nil
}

func redfishGet(client *http.Client, url, user, password string, into any) error {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	if user != "" {
		req.SetBasicAuth(user, password)
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return fmt.Errorf("the BMC refused the account")
	}
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("the BMC answered %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	return json.Unmarshal(body, into)
}

// ── SNMP ───────────────────────────────────────────────────────────────────────────────────────────

// vendorHints maps the start of a sysDescr to the name people use. A box describes itself in a sentence,
// and the first word of that sentence is almost always who made it — but not always, hence the list.
var vendorHints = []struct{ needle, vendor string }{
	{"cisco", "Cisco"}, {"juniper", "Juniper"}, {"mikrotik", "MikroTik"}, {"routeros", "MikroTik"},
	{"ubiquiti", "Ubiquiti"}, {"edgeswitch", "Ubiquiti"}, {"tp-link", "TP-Link"}, {"d-link", "D-Link"},
	{"netgear", "NETGEAR"}, {"procurve", "ProCurve"}, {"hewlett", "HPE"}, {"aruba", "Aruba"}, {"dell", "Dell"}, {"hp j", "HP"}, {"zyxel", "Zyxel"},
	{"mellanox", "Mellanox"}, {"huawei", "Huawei"}, {"eaton", "Eaton"}, {"apc ", "APC"}, {"schneider", "APC"},
	{"riello", "Riello"}, {"vertiv", "Vertiv"}, {"liebert", "Vertiv"}, {"cyberpower", "CyberPower"},
	{"legrand", "Legrand"}, {"raritan", "Raritan"}, {"tripp", "Tripp Lite"},
}

// snmpKindOf guesses what kind of box answered from what it says about itself. It is a guess, and the hub
// treats it as one: a collected device is a proposal a person accepts, not a record written behind their back.
func snmpKindOf(descr string) string {
	d := strings.ToLower(descr)
	switch {
	case strings.Contains(d, "ups") || strings.Contains(d, "uninterruptible"):
		return "ups"
	case strings.Contains(d, "pdu") || strings.Contains(d, "rack power") || strings.Contains(d, "power distribution"):
		return "pdu"
	case strings.Contains(d, "router") || strings.Contains(d, "routeros") || strings.Contains(d, "gateway"):
		return "router"
	case strings.Contains(d, "switch") || strings.Contains(d, "ethernet") || strings.Contains(d, "layer 2"):
		return "switch"
	default:
		return "other"
	}
}

func snmpVendorOf(descr string) string {
	d := strings.ToLower(descr)
	for _, hint := range vendorHints {
		if strings.Contains(d, hint.needle) {
			return hint.vendor
		}
	}
	return ""
}

// snmpDevice asks a box the three questions every manageable box answers, and turns them into a device.
func snmpDevice(host, community string) (*ReportedDevice, error) {
	values, err := snmpGet(host, community, [][]int{oidSysDescr, oidSysName, oidSysObjectID})
	if err != nil {
		return nil, err
	}
	descr, name := values[0], values[1]
	if descr == "" && name == "" {
		return nil, fmt.Errorf("answered, but said nothing about itself")
	}
	return &ReportedDevice{
		Kind:        snmpKindOf(descr),
		Address:     host,
		Name:        name,
		Vendor:      snmpVendorOf(descr),
		Model:       "",
		Serial:      "",
		Firmware:    "",
		Description: descr,
	}, nil
}
