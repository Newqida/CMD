package main

// Backups of a Proxmox host's guests, started by the collector that reads the host. The hub has no way to such a host of
// its own, so it hands one copy at a time with the source and hears how it goes.
//
//   - the administrator of THIS machine allowed it: `cmd-agent backups on` (CMD_AGENT_BACKUPS=on);
//   - the plan that asks for it was made and switched on by an admin in CMD;
//   - what Proxmox makes is an ordinary vzdump copy with the mark of its plan in the notes, "[CMD x7k2pq]". Only copies
//     with the mark of that same plan are ever removed, only of the guest just copied, and only past the number to keep.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const backupsSetting = "CMD_AGENT_BACKUPS"

// BackupWish is one copy to make.
type BackupWish struct {
	ID      string `json:"id"`
	Plan    string `json:"plan"`
	VMID    int    `json:"vmid"`
	Storage string `json:"storage"`
	Mode    string `json:"mode"`
	Keep    int    `json:"keep"` // 0 — remove nothing
	// the task this program already started for it, if it said so before it was restarted
	Task string `json:"task"`
}

// BackupReport says how it goes. State: running / ok / failed / not-allowed.
type BackupReport struct {
	ID     string `json:"id"`
	State  string `json:"state"`
	Task   string `json:"task,omitempty"`
	Detail string `json:"detail,omitempty"`
	Copy   string `json:"copy,omitempty"`
	Size   int64  `json:"size,omitempty"`
	Gone   int    `json:"removed,omitempty"`
}

type backupKeeper struct {
	id, task string
	started  time.Time
	done     *BackupReport // of the last one, repeated until the hub has heard it
}

var (
	storageRE = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9._-]{0,99}$`)
	planRE    = regexp.MustCompile(`^[a-z0-9]{6,12}$`)
)

func backupMark(plan string) string { return "[CMD " + plan + "]" }

func (r *pveReader) setBackupWish(w *BackupWish) { r.backupWish.Store(w) }

// send is a call that changes something. A ticket has to come with its second half for that.
func (r *pveReader) send(method, path string, form url.Values) (json.RawMessage, int, error) {
	var body *strings.Reader
	if method == http.MethodDelete {
		path, body = path+"?"+form.Encode(), strings.NewReader("")
	} else {
		body = strings.NewReader(form.Encode())
	}
	req, err := http.NewRequest(method, r.base+path, body)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if r.isToken() {
		req.Header.Set("Authorization", "PVEAPIToken="+r.src.Username+"="+r.secret.Password)
	} else {
		req.AddCookie(&http.Cookie{Name: "PVEAuthCookie", Value: url.QueryEscape(r.ticket)})
		req.Header.Set("CSRFPreventionToken", r.csrf)
	}
	raw, status, err := r.do(req)
	var reply struct {
		Data    json.RawMessage `json:"data"`
		Message string          `json:"message"`
		Errors  map[string]any  `json:"errors"`
	}
	_ = json.Unmarshal(raw, &reply)
	if err == nil && status/100 != 2 {
		why := strings.TrimSpace(reply.Message)
		for k, v := range reply.Errors {
			why += fmt.Sprintf(" %s: %v", k, v)
		}
		if status == http.StatusForbidden {
			why = "the account may not make backups: it needs VM.Backup and Datastore.AllocateSpace. " + why
		}
		return nil, status, fmt.Errorf("Proxmox refused (HTTP %d): %s", status, strings.TrimSpace(why)) //nolint:staticcheck // a name
	}
	return reply.Data, status, err
}

// tendBackup starts what is asked, or looks how it goes. Called once the round has been read and only when it could be.
func (r *pveReader) tendBackup(now time.Time) *BackupReport {
	w, k := r.backupWish.Load(), &r.backup
	if w == nil || w.ID == "" {
		k.done = nil
		return nil
	}
	if k.done != nil && k.done.ID == w.ID {
		return k.done
	}
	fail := func(why string) *BackupReport {
		k.done = &BackupReport{ID: w.ID, State: "failed", Task: k.task, Detail: why}
		return k.done
	}
	if k.id != w.ID {
		*k = backupKeeper{id: w.ID, task: w.Task, started: now}
		if k.task == "" {
			switch {
			case !allowedHere(r.cfg, backupsSetting):
				k.id = "" // asked again next round: the word may be given meanwhile
				return &BackupReport{ID: w.ID, State: "not-allowed"}
			case w.VMID < 100 || !planRE.MatchString(w.Plan) || !storageRE.MatchString(w.Storage) || w.Mode != "snapshot" && w.Mode != "suspend" && w.Mode != "stop":
				return fail("the plan is not one this agent can carry out")
			}
			raw, _, err := r.send(http.MethodPost, "/nodes/"+r.node+"/vzdump", url.Values{
				"vmid": {strconv.Itoa(w.VMID)}, "storage": {w.Storage}, "mode": {w.Mode}, "compress": {"zstd"},
				"notes-template": {backupMark(w.Plan) + " {{guestname}}"},
				// what the storage would tidy away by its own rules is not this program's to trigger
				"remove": {"0"},
			})
			if err != nil {
				return fail(err.Error())
			}
			if json.Unmarshal(raw, &k.task) != nil || !strings.HasPrefix(k.task, "UPID:") {
				return fail("Proxmox did not say which task it started")
			}
		}
		return &BackupReport{ID: w.ID, State: "running", Task: k.task}
	}
	raw, status, err := r.get("/nodes/" + r.node + "/tasks/" + url.PathEscape(k.task) + "/status")
	if err != nil || status/100 != 2 {
		return &BackupReport{ID: w.ID, State: "running", Task: k.task}
	}
	var task struct {
		Status     string `json:"status"`
		ExitStatus string `json:"exitstatus"`
		StartTime  int64  `json:"starttime"`
	}
	_ = json.Unmarshal(raw, &task)
	if task.Status != "stopped" {
		return &BackupReport{ID: w.ID, State: "running", Task: k.task}
	}
	if task.ExitStatus != "OK" && !strings.HasPrefix(task.ExitStatus, "WARNINGS") {
		return fail(firstOf(task.ExitStatus, "the task ended without a word"))
	}
	done := &BackupReport{ID: w.ID, State: "ok", Task: k.task}
	if task.ExitStatus != "OK" {
		done.Detail = task.ExitStatus
	}
	copies := r.copiesOf(w.Storage, w.VMID)
	if len(copies) > 0 && copies[0].CTime >= task.StartTime-5 {
		done.Copy, done.Size = copies[0].Volid, copies[0].Size
		for _, c := range tooMany(copies, w.Plan, w.Keep) {
			if _, _, err := r.send(http.MethodDelete, "/nodes/"+r.node+"/storage/"+w.Storage+"/content/"+url.PathEscape(c.Volid), url.Values{}); err != nil {
				done.Detail = "an old copy was not removed: " + err.Error()
				break
			}
			done.Gone++
		}
	}
	// the list of copies is asked again at once, so that the page shows the new one
	delete(r.asked, r.copiesPath(w.Storage))
	k.done = done
	return done
}

type pveCopy struct {
	Volid     string `json:"volid"`
	VMID      int    `json:"vmid"`
	CTime     int64  `json:"ctime"`
	Size      int64  `json:"size"`
	Notes     string `json:"notes"`
	Protected int    `json:"protected"`
}

func (r *pveReader) copiesPath(storage string) string {
	return "/nodes/" + r.node + "/storage/" + storage + "/content?content=backup"
}

// copiesOf lists the copies of one guest, the newest first.
func (r *pveReader) copiesOf(storage string, vmid int) []pveCopy {
	raw, status, err := r.get(r.copiesPath(storage) + "&vmid=" + strconv.Itoa(vmid))
	if err != nil || status/100 != 2 {
		return nil
	}
	var all []pveCopy
	_ = json.Unmarshal(raw, &all)
	out := []pveCopy{}
	for _, c := range all {
		if c.VMID == vmid {
			out = append(out, c)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CTime > out[j].CTime })
	return out
}

// tooMany: of the copies this plan made, those past the number to keep. A protected one is neither counted nor removed.
func tooMany(copies []pveCopy, plan string, keep int) []pveCopy {
	if keep <= 0 || !planRE.MatchString(plan) {
		return nil
	}
	out, own := []pveCopy{}, 0
	for _, c := range copies {
		if c.Protected != 0 || !strings.HasPrefix(c.Notes, backupMark(plan)) {
			continue
		}
		if own++; own > keep {
			out = append(out, c)
		}
	}
	return out
}
