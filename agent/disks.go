package main

// Physical disks, the ones behind a RAID controller among them: health, temperature, hours, wear, errors, and the bay.
//
// A controller shows the operating system one volume and keeps its disks to itself. Who can look past it differs:
//
//   - smartctl, on Linux: MegaRAID/PERC (-d megaraid,N) and Smart Array (-d cciss,N);
//   - the controller's own tool, on Linux and on Windows: storcli or perccli, ssacli;
//   - the management controller over the network, when it speaks Redfish (redfishDisks in sources_bmc_disks.go).
//
// smartctl on Windows cannot, so there the tool or the iDRAC/iLO is the way. The disks Windows sees itself it also
// measures itself, with nothing installed (disks_windows.go).
//
// `cmd-agent disks` runs on a timer and sends what it found; it only reads.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	disksPath       = "/api/agent/disks"
	raidToolTimeout = 60 * time.Second
	maxDisks        = 256
	diskInterval    = 2 * time.Minute // of `cmd-agent run`; the timer keeps to the same
)

// DiskReading is one physical disk. What nobody said stays out: a missing temperature is not a temperature of zero.
type DiskReading struct {
	Name      string `json:"name"` // how this machine calls it: sda, PhysicalDrive0, raid0-bay2
	Model     string `json:"model"`
	Serial    string `json:"serial"`
	SizeBytes int64  `json:"sizeBytes,omitempty"`
	Media     string `json:"media,omitempty"`    // hdd / ssd / nvme
	Protocol  string `json:"protocol,omitempty"` // ATA / SAS / NVMe
	RPM       int    `json:"rpm,omitempty"`
	// the controller it stands behind, and the bay by the number printed on the server
	Raid  string `json:"raid,omitempty"`
	Bay   *int   `json:"bay,omitempty"`
	State string `json:"state,omitempty"` // as the controller says it: Onln, Failed, Rbld, OK
	// ok / warn / fail; empty when nobody can say
	Health        string   `json:"health,omitempty"`
	TempC         *float64 `json:"tempC,omitempty"`
	Hours         *int64   `json:"hours,omitempty"`
	LifeLeft      *float64 `json:"lifeLeft,omitempty"` // of an SSD, in percent
	Reallocated   *int64   `json:"reallocated,omitempty"`
	Pending       *int64   `json:"pending,omitempty"`
	Uncorrectable *int64   `json:"uncorrectable,omitempty"`
	CRC           *int64   `json:"crc,omitempty"`
	LoadCycles    *int64   `json:"loadCycles,omitempty"`
}

func ptr[T any](v T) *T { return &v }

// raidReadings asks every tool there is on this machine. Reading by two ways is one disk, told by its serial.
func raidReadings(smart string) []DiskReading {
	return mergeReadingsBySerial(smartRaidDisks(smart), storcliDisks(), ssacliDisks())
}

// mergeReadingsBySerial: the first list to name a disk is kept, and the later ones fill in what it did not know.
func mergeReadingsBySerial(lists ...[]DiskReading) []DiskReading {
	out := []DiskReading{}
	for _, list := range lists {
	next:
		for _, d := range list {
			for i := range out {
				if sameSerial(out[i].Serial, d.Serial) {
					out[i].fillFrom(d)
					continue next
				}
			}
			out = append(out, d)
		}
	}
	// two boxes that each count their bays from the start: a number alone then says nothing
	seen, twice := map[int]bool{}, false
	for _, d := range out {
		if d.Bay != nil {
			twice = twice || seen[*d.Bay]
			seen[*d.Bay] = true
		}
	}
	for i := range out {
		if twice {
			out[i].Bay = nil
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	if len(out) > maxDisks {
		out = out[:maxDisks]
	}
	return out
}

// serialKey: tools pad a serial, and some append the vendor's part to it with a space.
func serialKey(s string) string { return strings.ToUpper(strings.Join(strings.Fields(s), "")) }

// sameSerial: a controller's tool prints the first eight characters of a Seagate's twenty, smartctl all of them.
func sameSerial(a, b string) bool {
	a, b = serialKey(a), serialKey(b)
	if len(a) > len(b) {
		a, b = b, a
	}
	return a != "" && (a == b || len(a) >= 8 && strings.HasPrefix(b, a))
}

func (d *DiskReading) fillFrom(o DiskReading) {
	for _, f := range []struct {
		to   *string
		from string
	}{{&d.Model, o.Model}, {&d.Media, o.Media}, {&d.Protocol, o.Protocol}, {&d.Raid, o.Raid}, {&d.State, o.State}, {&d.Health, o.Health}} {
		if *f.to == "" {
			*f.to = f.from
		}
	}
	// a controller that has given a disk up knows better than a disk that still finds itself well
	if o.Health == "fail" || (o.Health == "warn" && d.Health == "ok") {
		d.Health = o.Health
	}
	if d.Bay == nil {
		d.Bay = o.Bay
	}
	if d.SizeBytes == 0 {
		d.SizeBytes = o.SizeBytes
	}
	if d.RPM == 0 {
		d.RPM = o.RPM
	}
	if d.TempC == nil {
		d.TempC = o.TempC
	}
	if d.LifeLeft == nil {
		d.LifeLeft = o.LifeLeft
	}
	for _, f := range []struct{ to, from **int64 }{
		{&d.Hours, &o.Hours}, {&d.Reallocated, &o.Reallocated}, {&d.Pending, &o.Pending},
		{&d.Uncorrectable, &o.Uncorrectable}, {&d.CRC, &o.CRC}, {&d.LoadCycles, &o.LoadCycles},
	} {
		if *f.to == nil {
			*f.to = *f.from
		}
	}
}

// ── smartctl ──

type smartDevice struct {
	Name string `json:"name"`
	Type string `json:"type"`
}

type smartFull struct {
	Device struct {
		Protocol string `json:"protocol"`
	} `json:"device"`
	ModelName    string `json:"model_name"`
	SCSIVendor   string `json:"scsi_vendor"`
	SCSIProduct  string `json:"scsi_product"`
	SerialNumber string `json:"serial_number"`
	UserCapacity struct {
		Bytes int64 `json:"bytes"`
	} `json:"user_capacity"`
	RotationRate *int `json:"rotation_rate"`
	SmartStatus  *struct {
		Passed bool `json:"passed"`
	} `json:"smart_status"`
	Temperature struct {
		Current *float64 `json:"current"`
	} `json:"temperature"`
	PowerOnTime struct {
		Hours *int64 `json:"hours"`
	} `json:"power_on_time"`
	Attributes struct {
		Table []struct {
			ID    int    `json:"id"`
			Name  string `json:"name"`
			Value int64  `json:"value"`
			Raw   struct {
				Value int64 `json:"value"`
			} `json:"raw"`
		} `json:"table"`
	} `json:"ata_smart_attributes"`
	NVMe *struct {
		PercentageUsed int64 `json:"percentage_used"`
		MediaErrors    int64 `json:"media_errors"`
	} `json:"nvme_smart_health_information_log"`
	SCSIDefects *int64 `json:"scsi_grown_defect_list"`
	SCSIErrors  map[string]struct {
		Uncorrected int64 `json:"total_uncorrected_errors"`
	} `json:"scsi_error_counter_log"`
	SCSIUsed *int64 `json:"scsi_percentage_used_endurance_indicator"`
}

// parseSmart turns the answer of `smartctl -a -j` into a reading; false when there is no disk in it.
func parseSmart(raw []byte) (DiskReading, bool) {
	var s smartFull
	if json.Unmarshal(raw, &s) != nil || s.SerialNumber == "" {
		return DiskReading{}, false
	}
	d := DiskReading{
		Model: strings.TrimSpace(s.ModelName), Serial: strings.TrimSpace(s.SerialNumber), SizeBytes: s.UserCapacity.Bytes,
		TempC: s.Temperature.Current, Hours: s.PowerOnTime.Hours,
	}
	if d.Model == "" {
		d.Model = strings.TrimSpace(s.SCSIVendor + " " + s.SCSIProduct)
	}
	switch s.Device.Protocol {
	case "ATA", "NVMe":
		d.Protocol = s.Device.Protocol
	case "SCSI":
		d.Protocol = "SAS"
	}
	if s.RotationRate != nil {
		if d.RPM = *s.RotationRate; d.RPM > 0 {
			d.Media = "hdd"
		} else {
			d.Media = "ssd"
		}
	}
	if s.SmartStatus != nil {
		d.Health = health(s.SmartStatus.Passed)
	}
	for _, a := range s.Attributes.Table {
		raw := ptr(a.Raw.Value)
		switch a.ID {
		case 5:
			d.Reallocated = raw
		case 193:
			d.LoadCycles = raw
		case 197:
			d.Pending = raw
		case 187, 198:
			if d.Uncorrectable == nil || *raw > *d.Uncorrectable {
				d.Uncorrectable = raw
			}
		case 199:
			d.CRC = raw
		case 169, 177, 202, 231, 233:
			if d.Media == "ssd" && a.Value > 0 && a.Value <= 100 && (d.LifeLeft == nil || float64(a.Value) < *d.LifeLeft) {
				d.LifeLeft = ptr(float64(a.Value))
			}
		}
	}
	if s.NVMe != nil {
		d.Media, d.LifeLeft, d.Uncorrectable = "nvme", ptr(float64(max(0, 100-s.NVMe.PercentageUsed))), ptr(s.NVMe.MediaErrors)
	}
	if s.Device.Protocol == "SCSI" {
		d.Reallocated = s.SCSIDefects
		if len(s.SCSIErrors) > 0 {
			var sum int64
			for _, e := range s.SCSIErrors {
				sum += e.Uncorrected
			}
			d.Uncorrectable = &sum
		}
		if s.SCSIUsed != nil && d.Media == "ssd" {
			d.LifeLeft = ptr(float64(max(0, 100-*s.SCSIUsed)))
		}
	}
	return d, true
}

func smartScan(smart string) []smartDevice {
	raw, ok := runSmartctl(smart, "--scan-open", "-j")
	if !ok {
		return nil
	}
	var s struct {
		Devices []smartDevice `json:"devices"`
	}
	_ = json.Unmarshal(raw, &s)
	return s.Devices
}

var behindRaid = regexp.MustCompile(`(megaraid|cciss|aacraid|areca|3ware),(\d+)`)

func smartOne(smart string, dev smartDevice) (DiskReading, bool) {
	args := []string{"-a", "-j", dev.Name}
	if dev.Type != "" {
		args = append([]string{"-d", dev.Type}, args...)
	}
	raw, ok := runSmartctl(smart, args...)
	if !ok {
		return DiskReading{}, false
	}
	return parseSmart(raw)
}

// smartRaidDisks: the disks smartctl reaches through a controller. Its scan finds those of a MegaRAID; those of a
// Smart Array it does not list, so they are asked for by number (raidPorts, by platform).
func smartRaidDisks(smart string) []DiskReading {
	if smart == "" {
		return nil
	}
	out := []DiskReading{}
	for _, dev := range smartScan(smart) {
		m := behindRaid.FindStringSubmatch(dev.Type)
		if m == nil {
			continue
		}
		if d, ok := smartOne(smart, dev); ok {
			d.Name = "raid-" + m[1] + "-" + m[2]
			d.Raid = raidName()
			out = append(out, d)
		}
	}
	for _, port := range raidPorts() {
		missed := 0
		for n := 0; n < 64 && missed < 4; n++ {
			d, ok := smartOne(smart, smartDevice{Name: port, Type: "cciss," + strconv.Itoa(n)})
			if !ok {
				missed++
				continue
			}
			missed = 0
			d.Name, d.Raid = fmt.Sprintf("raid-cciss-%d", n), "Smart Array"
			out = append(out, d)
		}
	}
	return out
}

// ── the controllers' own tools ──

// raidTool finds a controller's tool: named in the settings, in the PATH, beside this program, or where its installer
// puts it.
func raidTool(names []string, places ...string) string {
	ext := ""
	if runtime.GOOS == "windows" {
		ext = ".exe"
	}
	if own := os.Getenv("CMD_RAID_TOOL"); own != "" {
		for _, n := range names {
			if strings.HasPrefix(strings.ToLower(filepath.Base(own)), strings.TrimSuffix(n, "64")) {
				return own
			}
		}
	}
	for _, n := range names {
		if p, err := exec.LookPath(n + ext); err == nil {
			return p
		}
	}
	if self, err := os.Executable(); err == nil {
		places = append(places, filepath.Dir(self))
	}
	for _, dir := range places {
		for _, n := range names {
			if p := filepath.Join(dir, n+ext); fileExists(p) {
				return p
			}
		}
	}
	return ""
}

func fileExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

func runRaidTool(path string, args ...string) []byte {
	cmd := exec.Command(path, args...)
	// storcli writes its log wherever it is started from
	cmd.Dir = os.TempDir()
	timer := time.AfterFunc(raidToolTimeout, func() {
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
	})
	defer timer.Stop()
	// a tool that finds no controller says so and fails; what it printed is what counts
	out, _ := cmd.Output()
	return out
}

func storcliDisks() []DiskReading {
	tool := raidTool([]string{"perccli64", "perccli2", "storcli64", "storcli2", "perccli", "storcli"}, storcliPlaces...)
	if tool == "" {
		return nil
	}
	names := parseStorcliNames(runRaidTool(tool, "/call", "show", "J", "nolog"))
	out := parseStorcli(runRaidTool(tool, "/call/eall/sall", "show", "all", "J", "nolog"), names)
	// disks wired straight to the controller have no enclosure and are listed on their own
	return append(out, parseStorcli(runRaidTool(tool, "/call/sall", "show", "all", "J", "nolog"), names)...)
}

type storcliAnswer struct {
	Controllers []struct {
		Status struct {
			Controller int `json:"Controller"`
		} `json:"Command Status"`
		Data map[string]json.RawMessage `json:"Response Data"`
	} `json:"Controllers"`
}

func parseStorcliNames(raw []byte) map[int]string {
	var a storcliAnswer
	out := map[int]string{}
	if json.Unmarshal(raw, &a) != nil {
		return out
	}
	for _, c := range a.Controllers {
		var name string
		if json.Unmarshal(c.Data["Product Name"], &name) == nil && name != "" {
			out[c.Status.Controller] = strings.TrimSpace(name)
		}
	}
	return out
}

var storcliDrive = regexp.MustCompile(`^Drive /c(\d+)(?:/e(\d+))?/s(\d+)$`)
var firstNumber = regexp.MustCompile(`-?\d+(?:\.\d+)?`)

// parseStorcli reads `/call/eall/sall show all J`: for every drive a row of the table under "Drive /c0/e32/s2" and its
// particulars under "Drive /c0/e32/s2 - Detailed Information", whose parts repeat the drive's name in their own.
func parseStorcli(raw []byte, names map[int]string) []DiskReading {
	var a storcliAnswer
	if json.Unmarshal(raw, &a) != nil {
		return nil
	}
	out := []DiskReading{}
	for _, c := range a.Controllers {
		for key, body := range c.Data {
			m := storcliDrive.FindStringSubmatch(key)
			if m == nil {
				continue
			}
			var row []map[string]any
			if json.Unmarshal(body, &row) != nil || len(row) == 0 {
				continue
			}
			ctl, _ := strconv.Atoi(m[1])
			slot, _ := strconv.Atoi(m[3])
			parts := map[string]json.RawMessage{}
			_ = json.Unmarshal(c.Data[key+" - Detailed Information"], &parts)
			state, attrs := map[string]any{}, map[string]any{}
			_ = json.Unmarshal(parts[key+" State"], &state)
			_ = json.Unmarshal(parts[key+" Device attributes"], &attrs)

			d := DiskReading{
				Name: fmt.Sprintf("raid%d-bay%d", ctl, slot), Bay: &slot, Raid: names[ctl], State: word(row[0], "State"),
				Model: firstOf(word(attrs, "Model Number"), word(row[0], "Model")), Serial: word(attrs, "SN"),
				SizeBytes: sizeInWords(firstOf(word(attrs, "Raw size"), word(row[0], "Size"))),
			}
			if m[2] != "" {
				d.Name = fmt.Sprintf("raid%d-e%s-bay%d", ctl, m[2], slot)
			}
			if d.Raid == "" {
				d.Raid = "RAID"
			}
			switch word(row[0], "Intf") {
			case "SATA":
				d.Protocol = "ATA"
			case "SAS":
				d.Protocol = "SAS"
			case "NVMe":
				d.Protocol = "NVMe"
			}
			switch word(row[0], "Med") {
			case "HDD":
				d.Media = "hdd"
			case "SSD":
				d.Media = "ssd"
			}
			if n := firstNumber.FindString(word(state, "Drive Temperature")); n != "" {
				if v, err := strconv.ParseFloat(n, 64); err == nil && v > 0 {
					d.TempC = &v
				}
			}
			d.Uncorrectable = countIn(state, "Media Error Count")
			predicted := countIn(state, "Predictive Failure Count")
			switch {
			case raidGaveUp(d.State):
				d.Health = "fail"
			case strings.EqualFold(word(state, "S.M.A.R.T alert flagged by drive"), "yes"), predicted != nil && *predicted > 0:
				d.Health = "fail"
			case strings.EqualFold(word(state, "S.M.A.R.T alert flagged by drive"), "no"):
				d.Health = "ok"
			}
			if d.Serial == "" {
				continue // an empty slot, or a disk that no longer answers with who it is
			}
			out = append(out, d)
		}
	}
	return out
}

// raidGaveUp: the states in which a controller no longer uses a disk because of the disk.
func raidGaveUp(state string) bool {
	switch strings.ToLower(state) {
	case "failed", "offln", "ubad", "ugunsp", "ubunsp", "msng":
		return true
	}
	return false
}

func word(m map[string]any, key string) string {
	switch v := m[key].(type) {
	case string:
		if s := strings.TrimSpace(v); s != "N/A" && s != "NA" && s != "-" {
			return s
		}
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	}
	return ""
}

func countIn(m map[string]any, key string) *int64 {
	if v, err := strconv.ParseInt(word(m, key), 10, 64); err == nil && v >= 0 {
		return &v
	}
	return nil
}

func firstOf(list ...string) string {
	for _, s := range list {
		if s != "" {
			return s
		}
	}
	return ""
}

var sizeWords = regexp.MustCompile(`^\s*([\d.]+)\s*([KMGTP])i?B`)

// sizeInWords: "279.396 GB [0x22ecb25c Sectors]" of storcli counts in 1024s whatever it calls them.
func sizeInWords(s string) int64 { return sizeOf(s, 1024) }

func sizeOf(s string, k float64) int64 {
	m := sizeWords.FindStringSubmatch(s)
	if m == nil {
		return 0
	}
	v, err := strconv.ParseFloat(m[1], 64)
	if err != nil {
		return 0
	}
	for i := strings.Index("KMGTP", m[2]); i >= 0; i-- {
		v *= k
	}
	return int64(v)
}

func ssacliDisks() []DiskReading {
	tool := raidTool([]string{"ssacli", "hpssacli", "hpacucli"}, ssacliPlaces...)
	if tool == "" {
		return nil
	}
	return parseSsacli(string(runRaidTool(tool, "ctrl", "all", "show", "config", "detail")))
}

var ssacliController = regexp.MustCompile(`^(\S.*?) in Slot (\S+)`)

// parseSsacli reads the indented text of `ctrl all show config detail`: a controller, and under it every drive as a
// "physicaldrive 1I:1:2" with a "Name: value" on each line after it.
func parseSsacli(text string) []DiskReading {
	out := []DiskReading{}
	controller, slot := "", ""
	var cur *DiskReading
	flush := func() {
		if cur != nil && cur.Serial != "" {
			out = append(out, *cur)
		}
		cur = nil
	}
	for _, line := range strings.Split(text, "\n") {
		trimmed := strings.TrimSpace(line)
		if m := ssacliController.FindStringSubmatch(strings.TrimRight(line, "\r")); m != nil {
			flush()
			controller, slot = m[1], m[2]
			continue
		}
		if id, ok := strings.CutPrefix(trimmed, "physicaldrive "); ok && !strings.Contains(id, "(") {
			flush()
			cur = &DiskReading{Name: "raid" + slot + "-" + strings.ReplaceAll(id, ":", "-"), Raid: controller}
			continue
		}
		key, value, found := strings.Cut(trimmed, ": ")
		if !found {
			// a heading of the next thing: a logical drive, an enclosure, a port
			if trimmed != "" {
				flush()
			}
			continue
		}
		if cur == nil {
			continue
		}
		value = strings.TrimSpace(value)
		number, isNumber := strconv.ParseInt(firstNumber.FindString(value), 10, 64)
		switch strings.TrimSpace(key) {
		case "Bay":
			// "1E:1:3" is a shelf on an external port, with bays of its own
			if port, _, _ := strings.Cut(strings.TrimPrefix(cur.Name, "raid"+slot+"-"), "-"); isNumber == nil && !strings.HasSuffix(port, "E") {
				cur.Bay = ptr(int(number))
			}
		case "Status":
			cur.State = value
			switch {
			case value == "OK":
				cur.Health = "ok"
			case strings.HasPrefix(value, "Predictive"), strings.HasPrefix(value, "Failed"):
				cur.Health = "fail"
			}
		case "Interface Type":
			switch {
			case strings.Contains(value, "NVMe"):
				cur.Protocol, cur.Media = "NVMe", "nvme"
			case strings.Contains(value, "SATA"):
				cur.Protocol = "ATA"
			case strings.Contains(value, "SAS"):
				cur.Protocol = "SAS"
			}
			if strings.Contains(value, "Solid State") {
				cur.Media = "ssd"
			} else if cur.Media == "" {
				cur.Media = "hdd"
			}
		case "Size":
			cur.SizeBytes = sizeOf(value, 1000)
		case "Rotational Speed":
			if isNumber == nil {
				cur.RPM = int(number)
			}
		case "Serial Number":
			cur.Serial = value
		case "Model":
			cur.Model = strings.Join(strings.Fields(value), " ")
		case "Current Temperature (C)":
			if isNumber == nil && number > 0 {
				cur.TempC = ptr(float64(number))
			}
		case "Power On Hours":
			if isNumber == nil {
				cur.Hours = &number
			}
		case "Usage remaining":
			if v, err := strconv.ParseFloat(firstNumber.FindString(value), 64); err == nil && v >= 0 && v <= 100 {
				cur.LifeLeft = &v
			}
		}
	}
	flush()
	return out
}

// ── sending ──

// sendDisks is `cmd-agent disks`: one round.
func sendDisks(cfg *Config) error {
	if err := cfg.requireHub(); err != nil {
		return err
	}
	// an empty list is sent as well: it says that this server is there, and the answer may carry an update (selfupdate.go)
	list := []DiskReading{}
	if !isContainer(virtKind()) { // the disks a container sees are its host's, and the host tells of them itself
		list = append(list, diskReadings()...)
	}
	token, err := readToken(cfg.TokenFile)
	if err != nil {
		return err
	}
	body, err := json.Marshal(map[string]any{"disks": list})
	if err != nil {
		return err
	}
	status, reply, err := post(cfg, disksPath, token, body)
	switch {
	case err != nil:
		return err
	case status == http.StatusNotFound:
		return nil // a hub older than this agent
	case status/100 != 2:
		return fmt.Errorf("the hub refused the disks (%d): %s", status, reason(string(reply)))
	}
	var said struct{ Update string }
	if json.Unmarshal(reply, &said) == nil {
		noteUpdate(cfg, said.Update)
	}
	return nil
}
