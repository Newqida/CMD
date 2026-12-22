package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOnlyItsOwnCopiesAreTooMany(t *testing.T) {
	list := []pveCopy{{Volid: "e", Notes: "[CMD abc123] web"}, {Volid: "d", Notes: "by hand"}, {Volid: "c", Notes: "[CMD abc123] web", Protected: 1}, {Volid: "b", Notes: "[CMD abc123] web"}, {Volid: "a", Notes: "[CMD abc123] web"}, {Volid: "0"}, {Volid: "00", Notes: "[CMD other1] web"}}
	got := ""
	for _, c := range tooMany(list, "abc123", 2) {
		got += c.Volid
	}
	if got != "a" || len(tooMany(list, "abc123", 0)) != 0 {
		t.Errorf("%q", got)
	}
}

func TestBackupIsStartedOnceAndTidiedAfter(t *testing.T) {
	calls, status := []string{}, `{"data":{"status":"running"}}`
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		switch {
		case q.Method == http.MethodPost:
			_ = q.ParseForm()
			calls = append(calls, "start "+q.Form.Get("vmid")+" "+q.Form.Get("storage")+" "+q.Form.Get("remove")+" "+q.Header.Get("CSRFPreventionToken"))
			fmt.Fprint(w, `{"data":"UPID:pve:1:2:3:vzdump:101:root@pam:"}`)
		case q.Method == http.MethodDelete:
			calls = append(calls, "remove "+q.URL.Path)
			fmt.Fprint(w, `{"data":null}`)
		case strings.HasSuffix(q.URL.Path, "/status"):
			fmt.Fprint(w, status)
		default:
			fmt.Fprint(w, `{"data":[{"volid":"nas:backup/old.zst","vmid":101,"ctime":50,"size":1,"notes":"[CMD abc123] web"},{"volid":"nas:backup/hand.zst","vmid":101,"ctime":40,"size":1,"notes":"[CMD zzz999] web"},
			{"volid":"nas:backup/new.zst","vmid":101,"ctime":1000,"size":7,"notes":"[CMD abc123] web"},{"volid":"nas:backup/other.zst","vmid":102,"ctime":1001,"size":9,"notes":"[CMD abc123] db"}]}`)
		}
	}))
	defer srv.Close()
	cfg := testConfig(t)
	cfg.ConfigFile = filepath.Join(t.TempDir(), "conf")
	r := newPveReader(cfg, Source{ID: "p1", Kind: "proxmox", Address: strings.TrimPrefix(srv.URL, "https://"), Username: "root@pam", Rev: 1}, &sourceSecret{})
	r.node, r.ticket, r.csrf = "pve", "t", "c"
	now := time.Now()
	wish := &BackupWish{ID: "r1", Plan: "abc123", VMID: 101, Storage: "nas", Mode: "snapshot", Keep: 1}
	r.setBackupWish(wish)
	if err := setAllowed(cfg, "backups", []string{"off"}); err != nil {
		t.Fatal(err)
	}
	if got := r.tendBackup(now); got.State != "not-allowed" || len(calls) > 0 {
		t.Fatalf("%+v %v", got, calls)
	}
	if err := setAllowed(cfg, "backups", []string{"on"}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		if got := r.tendBackup(now); got.State != "running" || got.Task == "" {
			t.Fatalf("%+v", got)
		}
	}
	status = `{"data":{"status":"stopped","exitstatus":"OK","starttime":990}}`
	for i := 0; i < 2; i++ {
		if got := r.tendBackup(now); got.State != "ok" || got.Copy != "nas:backup/new.zst" || got.Size != 7 || got.Gone != 1 {
			t.Fatalf("%+v", got)
		}
	}
	if want := "start 101 nas 0 c|remove /api2/json/nodes/pve/storage/nas/content/nas:backup/old.zst"; strings.Join(calls, "|") != want {
		t.Errorf("%v", calls)
	}
	// started before this program was restarted: looked after, not started again
	calls = nil
	r.backup = backupKeeper{}
	r.setBackupWish(&BackupWish{ID: "r2", Plan: "abc123", VMID: 101, Storage: "nas", Mode: "snapshot", Task: "UPID:pve:9:"})
	r.tendBackup(now)
	status = `{"data":{"status":"stopped","exitstatus":"job errors","starttime":990}}`
	if got := r.tendBackup(now); got.State != "failed" || got.Detail != "job errors" || len(calls) > 0 {
		t.Errorf("%+v %v", got, calls)
	}
	r.setBackupWish(&BackupWish{ID: "r3", Plan: "abc123", VMID: 101, Storage: "../x", Mode: "snapshot"})
	if got := r.tendBackup(now); got.State != "failed" || len(calls) > 0 {
		t.Errorf("%+v %v", got, calls)
	}
}
