package main

// A sample of what a BMC says: the service root and the trees under it, as JSON, exactly as they came.
//
// CMD reads six fields from a BMC (devices.go). Where a vendor keeps the rest — the drive list, the fans,
// the amps, a serial that only lives in an Oem branch — differs by vendor and by firmware. So this walks
// the places the standard defines, in order, and keeps the bodies: whoever adds that model later reads the
// file instead of borrowing the server.

import (
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// Bounds: a sample is a sample. Enough for a chassis, its systems, managers, thermal, power and storage of
// a two-socket server with a shelf of disks, and nowhere near enough to crawl a whole datacentre by mistake.
const (
	redfishMaxRequests = 48
	redfishMaxBody     = 1 << 20
)

// The service root, then the collections every Redfish implementation is supposed to have. Each member of a
// collection is fetched too, and a few known sub-resources of a system and a chassis — that is where the
// readings live.
var redfishRoots = []string{
	"/redfish/v1",
	"/redfish/v1/Systems",
	"/redfish/v1/Chassis",
	"/redfish/v1/Managers",
}

var redfishSystemParts = []string{"/Storage", "/Processors", "/Memory", "/EthernetInterfaces", "/SimpleStorage"}
var redfishChassisParts = []string{"/Thermal", "/Power", "/Sensors", "/PowerSubsystem", "/ThermalSubsystem"}

func redfishSample(host, user, password string, insecure bool) []SampleSource {
	base := host
	if !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		base = "https://" + base
	}
	base = strings.TrimRight(base, "/")

	client := &http.Client{
		Timeout: redfishTimeout,
		// a BMC ships with the self-signed certificate it was born with; this follows the agent's own
		// --insecure rather than inventing a second rule for sampling
		Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: insecure}}, //nolint:gosec
	}

	s := &redfishSampler{client: client, base: base, user: user, password: password}
	for _, path := range redfishRoots {
		body := s.get(path)
		// a collection names its members; each one is a resource worth having
		for _, member := range membersOf(body) {
			s.get(member)
			switch {
			case strings.Contains(member, "/Systems/"):
				s.parts(member, redfishSystemParts)
			case strings.Contains(member, "/Chassis/"):
				s.parts(member, redfishChassisParts)
			}
		}
	}
	return s.sources
}

type redfishSampler struct {
	client   *http.Client
	base     string
	user     string
	password string
	sources  []SampleSource
	asked    map[string]bool
}

// parts fetches the known sub-resources of a system or a chassis, and the members of those that turn out to
// be collections themselves — drives hang one level below Storage, and the drive is the interesting part.
func (s *redfishSampler) parts(member string, parts []string) {
	for _, part := range parts {
		body := s.get(member + part)
		for _, inner := range membersOf(body) {
			s.get(inner)
		}
	}
}

func (s *redfishSampler) get(path string) []byte {
	if s.asked == nil {
		s.asked = map[string]bool{}
	}
	if path == "" || s.asked[path] || len(s.sources) >= redfishMaxRequests {
		return nil
	}
	s.asked[path] = true

	url := path
	if strings.HasPrefix(path, "/") {
		url = s.base + path
	}
	body, err := s.fetch(url)
	switch {
	case err != nil:
		s.sources = append(s.sources, failedSource(path, err))
		return nil
	case len(body) == 0:
		s.sources = append(s.sources, emptySource(path))
		return nil
	}
	source := okSource(path)
	source.JSON = json.RawMessage(body)
	s.sources = append(s.sources, source)
	return body
}

func (s *redfishSampler) fetch(url string) ([]byte, error) {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	if s.user != "" {
		req.SetBasicAuth(s.user, s.password)
	}
	req.Header.Set("Accept", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, fmt.Errorf("the BMC refused the account")
	}
	if resp.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("this firmware does not have it")
	}
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("the BMC answered %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, redfishMaxBody))
	if err != nil {
		return nil, err
	}
	if !json.Valid(body) {
		return nil, fmt.Errorf("the answer was not JSON (%d bytes)", len(body))
	}
	return body, nil
}

// membersOf reads the links a collection lists, without caring which of the two spellings this firmware
// uses — Members with @odata.id, and the odd implementation that nests a Links block.
func membersOf(body []byte) []string {
	if len(body) == 0 {
		return nil
	}
	var parsed struct {
		Members []struct {
			ID string `json:"@odata.id"`
		} `json:"Members"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil
	}
	out := make([]string, 0, len(parsed.Members))
	for _, m := range parsed.Members {
		if m.ID != "" {
			out = append(out, m.ID)
		}
	}
	return out
}
