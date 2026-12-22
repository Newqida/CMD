package main

// Reading a Proxmox host over its API, with the login somebody typed on the site's page: a user and password, or an
// API token (user@realm!name and its secret). Every call here is a GET except the one that exchanges the password for a
// ticket; what is asked is the list below and nothing the hub sends can add to it. Making a backup is in backups.go.

import (
	"bytes"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync/atomic"
	"time"
)

const (
	pvePort       = "8006"
	pveTimeout    = 12 * time.Second
	pveMaxReply   = 4 << 20
	pveTicketLife = 90 * time.Minute // Proxmox takes a ticket for two hours
	pveMaxGuests  = 200
	pveMaxDisks   = 64
)

// How often each question is asked. The figures that move go with every round; what a disk or a configuration says
// does not change between two looks, and asking a disk for its SMART is work for the disk.
const (
	everyRound  = 0
	everyMinute = time.Minute
	everyTwo    = 2 * time.Minute
	everyFive   = 5 * time.Minute
	everyHalf   = 30 * time.Minute
)

type pveReader struct {
	certPin
	secret *sourceSecret
	base   string
	client *http.Client

	backupWish atomic.Pointer[BackupWish]
	backup     backupKeeper

	ticket   string
	csrf     string
	ticketAt time.Time
	asked    map[string]time.Time
	denied   map[string]bool
	node     string
	pools    []string
	disks    []string
	self     *bool
	// Proxmox before 8.3 has no metrics to give out, and an account may not be let at them
	noExport time.Time
}

// pveSmartAtOnce: asking a disk takes a good part of a second, so after the first round they take turns — a round
// that waited for a dozen of them would leave the figures of everything else standing still.
const pveSmartAtOnce = 2

func newPveReader(cfg *Config, s Source, secret *sourceSecret) *pveReader {
	r := &pveReader{certPin: certPin{cfg: cfg, src: s}, secret: secret, asked: map[string]time.Time{}, denied: map[string]bool{}}
	host := s.Address
	if _, _, err := net.SplitHostPort(host); err != nil {
		host = net.JoinHostPort(strings.Trim(host, "[]"), pvePort)
	}
	r.base = "https://" + host + "/api2/json"
	r.client = &http.Client{
		Timeout: pveTimeout,
		// an API that answers with a redirect is not the API: a login is not carried to another address
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{
			MaxIdleConnsPerHost: 4,
			IdleConnTimeout:     2 * time.Minute,
			TLSHandshakeTimeout: pveTimeout,
			TLSClientConfig: &tls.Config{
				MinVersion: tls.VersionTLS12,
				// Proxmox signs its own certificate, so there is no authority to ask. Instead the certificate seen
				// the first time is remembered, and from then on nothing else is accepted (VerifyConnection runs on
				// every handshake, before a single byte of the login is sent).
				InsecureSkipVerify: true, //nolint:gosec
				VerifyConnection:   r.verify,
			},
		},
	}
	return r
}

// colons writes a fingerprint the way Proxmox shows it, so the two can be compared by eye.
func colons(b []byte) string {
	h := strings.ToUpper(hex.EncodeToString(b))
	parts := make([]string, 0, len(h)/2)
	for i := 0; i < len(h); i += 2 {
		parts = append(parts, h[i:i+2])
	}
	return strings.Join(parts, ":")
}

func (r *pveReader) read(now time.Time) *SourceResult {
	res := &SourceResult{Readings: map[string]json.RawMessage{}}
	err := r.gather(now, res)
	if err == nil {
		res.Backup = r.tendBackup(now)
	}
	res.Fingerprint, res.Node = r.seen, r.node
	var known *sourceError
	switch {
	case err == nil && len(r.denied) > 0:
		names := make([]string, 0, len(r.denied))
		for p := range r.denied {
			names = append(names, p)
		}
		sort.Strings(names)
		if len(names) > 6 {
			names = append(names[:6], "…")
		}
		res.Status, res.Detail = "limited", strings.Join(names, ", ")
	case err == nil:
		res.Status = "ok"
	case errors.As(err, &known):
		res.Status, res.Detail = known.status, known.detail
	default:
		res.Status, res.Detail = "error", err.Error()
	}
	return res
}

func (r *pveReader) gather(now time.Time, res *SourceResult) error {
	if err := r.login(now); err != nil {
		return err
	}
	if r.node == "" {
		if err := r.findNode(); err != nil {
			return err
		}
	}
	until := now.Add(sourceDeadline)
	n := "/nodes/" + r.node

	// ask keeps an answer under the path it came from. A refusal is remembered and said once; silence ends the round.
	ask := func(path string, every time.Duration) (json.RawMessage, error) {
		if every > 0 {
			if at, ok := r.asked[path]; ok && now.Sub(at) < every {
				return nil, nil
			}
		}
		if time.Now().After(until) {
			return nil, nil // the rest waits for the next round
		}
		data, status, err := r.get(path)
		switch {
		case err != nil:
			return nil, err
		case status == http.StatusUnauthorized:
			r.ticket = ""
			return nil, &sourceError{"wrong-login", "Proxmox stopped accepting the login"}
		case status == http.StatusForbidden:
			r.denied[generic(path)] = true
			r.asked[path] = now
			return nil, nil
		case status/100 != 2:
			r.asked[path] = now // a node without ZFS or LVM answers with an error of its own; that is an answer
			return nil, nil
		}
		delete(r.denied, generic(path))
		r.asked[path] = now
		res.Readings[path] = data
		return data, nil
	}

	status, err := ask(n+"/status", everyRound)
	if err != nil {
		return err
	}
	if status == nil && r.denied[generic(n+"/status")] {
		return &sourceError{"no-rights", "the account may not look at the node — it needs the role PVEAuditor on /"}
	}

	type guest struct {
		VMID   int    `json:"vmid"`
		Status string `json:"status"`
		kind   string
	}
	guests := []guest{}
	for _, kind := range []string{"lxc", "qemu"} {
		raw, err := ask(n+"/"+kind, everyRound)
		if err != nil {
			return err
		}
		var rows []guest
		_ = json.Unmarshal(raw, &rows)
		for _, g := range rows {
			g.kind = kind
			guests = append(guests, g)
		}
	}
	if len(guests) > pveMaxGuests {
		guests = guests[:pveMaxGuests]
	}

	for _, q := range []struct {
		path  string
		every time.Duration
	}{
		{n + "/tasks?limit=60&source=all", everyMinute},
		{n + "/rrddata?timeframe=hour&cf=AVERAGE", everyMinute},
		{n + "/network", everyFive},
		{n + "/disks/lvm", everyFive},
		{"/storage", everyFive},
	} {
		if _, err := ask(q.path, q.every); err != nil {
			return err
		}
	}

	// the copies on every storage that holds any
	raw, err := ask(n+"/storage", everyRound)
	if err != nil {
		return err
	}
	var storages []struct {
		Storage string `json:"storage"`
		Content string `json:"content"`
		Active  int    `json:"active"`
	}
	_ = json.Unmarshal(raw, &storages)
	for _, s := range storages {
		if s.Active == 1 && strings.Contains(s.Content, "backup") && storageRE.MatchString(s.Storage) {
			if _, err := ask(r.copiesPath(s.Storage), everyFive); err != nil {
				return err
			}
		}
	}

	if raw, err := ask(n+"/disks/zfs", everyFive); err != nil {
		return err
	} else if raw != nil {
		var rows []struct {
			Name string `json:"name"`
		}
		_ = json.Unmarshal(raw, &rows)
		r.pools = r.pools[:0]
		for _, p := range rows {
			r.pools = append(r.pools, p.Name)
		}
	}
	for _, p := range r.pools {
		if _, err := ask(n+"/disks/zfs/"+url.PathEscape(p), everyFive); err != nil {
			return err
		}
	}

	// skipsmart: without it Proxmox runs smartctl on every disk for this one list
	if raw, err := ask(n+"/disks/list?skipsmart=1", everyFive); err != nil {
		return err
	} else if raw != nil {
		var rows []struct {
			Devpath string `json:"devpath"`
		}
		_ = json.Unmarshal(raw, &rows)
		r.disks = r.disks[:0]
		for _, d := range rows {
			if d.Devpath != "" && len(r.disks) < pveMaxDisks {
				r.disks = append(r.disks, d.Devpath)
			}
		}
	}
	due := []string{}
	known := false
	for _, d := range r.disks {
		path := n + "/disks/smart?disk=" + url.QueryEscape(d)
		at, asked := r.asked[path]
		known = known || asked
		if !asked || now.Sub(at) >= everyTwo {
			due = append(due, path)
		}
	}
	// the one that waited longest goes first
	sort.SliceStable(due, func(i, j int) bool { return r.asked[due[i]].Before(r.asked[due[j]]) })
	if known && len(due) > pveSmartAtOnce {
		due = due[:pveSmartAtOnce]
	}
	for _, path := range due {
		if _, err := ask(path, everyTwo); err != nil {
			return err
		}
	}

	// the node's network counters, ten seconds old at most; its history (rrddata) is a minute behind
	if now.After(r.noExport) {
		path := "/cluster/metrics/export?local-only=1&history=0"
		data, status, err := r.get(path)
		switch {
		case err != nil:
			return err
		case status/100 == 2:
			res.Readings[path] = data
		default:
			r.noExport = now.Add(everyHalf)
		}
	}

	macs := map[string]bool{}
	for _, i := range interfaces() {
		macs[strings.ToLower(i.MAC)] = true
	}
	for _, g := range guests {
		at := fmt.Sprintf("%s/%s/%d", n, g.kind, g.VMID)
		raw, err := ask(at+"/config", everyHalf)
		if err != nil {
			return err
		}
		if raw != nil {
			clean, ours := guestConfig(raw, macs)
			res.Readings[at+"/config"] = clean
			if ours {
				yes := true
				r.self = &yes
			}
		}
		if g.Status == "running" {
			if _, err := ask(at+"/rrddata?timeframe=day&cf=AVERAGE", everyHalf); err != nil {
				return err
			}
		}
	}
	// The host under this very container: its firmware is visible from in here, and no API of Proxmox tells the
	// make and model of the machine it runs on.
	if r.self != nil && *r.self {
		res.Enclosures = enclosures()
		res.Slots = slots()
		res.Host = hostFigures()
		s := systemInfo()
		if s.Model != "" {
			res.System = &s
		}
	}
	return nil
}

var macRE = regexp.MustCompile(`(?i)([0-9a-f]{2}:){5}[0-9a-f]{2}`)

// guestConfig leaves out of a guest's configuration everything that could be somebody's secret, and says whether
// one of its network cards is this machine's own.
func guestConfig(raw json.RawMessage, own map[string]bool) (json.RawMessage, bool) {
	var all map[string]any
	if json.Unmarshal(raw, &all) != nil {
		return json.RawMessage("{}"), false
	}
	keep := map[string]any{}
	ours := false
	for k, v := range all {
		switch {
		case k == "cores", k == "sockets", k == "memory", k == "swap", k == "rootfs", k == "scsi0", k == "virtio0",
			k == "onboot", k == "ostype", k == "tags", k == "unprivileged", k == "features", k == "description",
			k == "hostname", k == "name":
			keep[k] = v
		case strings.HasPrefix(k, "ipconfig"):
			// a VM's cloud-init address: the one way its IP shows in the config
			keep[k] = v
		case strings.HasPrefix(k, "net"):
			text, _ := v.(string)
			for _, m := range macRE.FindAllString(text, -1) {
				ours = ours || own[strings.ToLower(m)]
			}
			keep[k] = v
		}
	}
	out, err := json.Marshal(keep)
	if err != nil {
		return json.RawMessage("{}"), ours
	}
	return out, ours
}

// generic turns the path of one guest or disk into the kind of question it is, for telling a person what is missing.
var guestPath = regexp.MustCompile(`/(lxc|qemu)/\d+`)

func generic(path string) string {
	path, _, _ = strings.Cut(path, "?")
	path = guestPath.ReplaceAllString(path, "/$1/*")
	if i := strings.Index(path, "/disks/zfs/"); i >= 0 {
		path = path[:i] + "/disks/zfs/*"
	}
	return path
}

func (r *pveReader) isToken() bool { return strings.Contains(r.src.Username, "!") }

func (r *pveReader) login(now time.Time) error {
	if r.isToken() || r.ticket != "" && now.Sub(r.ticketAt) < pveTicketLife {
		return nil
	}
	user := r.src.Username
	if !strings.Contains(user, "@") {
		user += "@pam" // what the login page of Proxmox offers first
	}
	form := url.Values{"username": {user}, "password": {r.secret.Password}}
	req, err := http.NewRequest(http.MethodPost, r.base+"/access/ticket", strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	body, status, err := r.do(req)
	if err != nil {
		return err
	}
	if status == http.StatusUnauthorized {
		return &sourceError{"wrong-login", "Proxmox does not accept this user and password"}
	}
	var reply struct {
		Data struct {
			Ticket  string `json:"ticket"`
			CSRF    string `json:"CSRFPreventionToken"`
			NeedTFA any    `json:"NeedTFA"`
		} `json:"data"`
	}
	if status/100 != 2 || json.Unmarshal(body, &reply) != nil || reply.Data.Ticket == "" {
		return &sourceError{"error", fmt.Sprintf("this does not answer like a Proxmox (HTTP %d)", status)}
	}
	if reply.Data.NeedTFA != nil || strings.HasPrefix(reply.Data.Ticket, "PVE:!tfa!") {
		return &sourceError{"needs-token", "the account asks for a second factor — use an API token instead of the password"}
	}
	r.ticket, r.csrf, r.ticketAt = reply.Data.Ticket, reply.Data.CSRF, now
	return nil
}

// findNode learns which node of a cluster stands behind this address; a host on its own has only one.
func (r *pveReader) findNode() error {
	raw, status, err := r.get("/nodes")
	if err != nil {
		return err
	}
	if status == http.StatusUnauthorized {
		r.ticket = ""
		return &sourceError{"wrong-login", "Proxmox does not accept this login"}
	}
	var nodes []struct {
		Node string `json:"node"`
	}
	if status/100 != 2 || json.Unmarshal(raw, &nodes) != nil {
		return &sourceError{"error", fmt.Sprintf("this does not answer like a Proxmox (HTTP %d)", status)}
	}
	if len(nodes) == 1 {
		return r.takeNode(nodes[0].Node)
	}
	if raw, status, err = r.get("/cluster/status"); err != nil {
		return err
	}
	var members []struct {
		Type  string `json:"type"`
		Name  string `json:"name"`
		Local int    `json:"local"`
	}
	if status/100 == 2 && json.Unmarshal(raw, &members) == nil {
		for _, m := range members {
			if m.Type == "node" && m.Local == 1 {
				return r.takeNode(m.Name)
			}
		}
	}
	return &sourceError{"no-rights", "the account sees no node — it needs the role PVEAuditor on /"}
}

var nodeRE = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$`)

func (r *pveReader) takeNode(name string) error {
	if !nodeRE.MatchString(name) {
		return &sourceError{"error", "the node has a name no node can have"}
	}
	r.node = name
	return nil
}

// get returns the `data` of an answer.
func (r *pveReader) get(path string) (json.RawMessage, int, error) {
	req, err := http.NewRequest(http.MethodGet, r.base+path, nil)
	if err != nil {
		return nil, 0, err
	}
	if r.isToken() {
		req.Header.Set("Authorization", "PVEAPIToken="+r.src.Username+"="+r.secret.Password)
	} else {
		req.AddCookie(&http.Cookie{Name: "PVEAuthCookie", Value: url.QueryEscape(r.ticket)})
	}
	body, status, err := r.do(req)
	if err != nil || status/100 != 2 {
		return nil, status, err
	}
	var reply struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.NewDecoder(bytes.NewReader(body)).Decode(&reply); err != nil {
		return nil, status, &sourceError{"error", "the answer to " + generic(path) + " could not be read"}
	}
	return reply.Data, status, nil
}

func (r *pveReader) do(req *http.Request) ([]byte, int, error) {
	req.Header.Set("Accept", "application/json")
	res, err := r.client.Do(req)
	if err != nil {
		if r.changed {
			return nil, 0, r.problem()
		}
		// never the error whole: it repeats the address and may repeat more
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			return nil, 0, &sourceError{"no-answer", "no answer in time"}
		}
		return nil, 0, &sourceError{"no-answer", "the connection failed: " + lastPart(err)}
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, pveMaxReply))
	if err != nil {
		return nil, 0, &sourceError{"no-answer", "the answer broke off"}
	}
	return body, res.StatusCode, nil
}

func lastPart(err error) string {
	parts := strings.Split(err.Error(), ": ")
	return parts[len(parts)-1]
}
