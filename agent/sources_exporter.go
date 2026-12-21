package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

// An exporter source is a Prometheus endpoint on another machine of the site — the textfile metrics CMD's own
// collectors write there (the gateway's flow-exporter: who talks to whom through it). Only CMD's metrics are
// taken (cmd_*): the rest of a node_exporter is that machine's business, and a page of it every half minute
// would be most of what the collector sends.
const (
	exporterTimeout  = 10 * time.Second
	exporterMaxBytes = 8 << 20 // a node_exporter page is a few hundred kB; this is far past any of them
	exporterMaxLines = 20000
	exporterPrefix   = "cmd_"
)

type exporterReader struct {
	url    string
	client *http.Client
}

func newExporterReader(s Source) *exporterReader {
	host, port, err := net.SplitHostPort(s.Address)
	if err != nil {
		host, port = strings.Trim(s.Address, "[]"), "9100"
	}
	return &exporterReader{
		url: "http://" + net.JoinHostPort(host, port) + "/metrics",
		client: &http.Client{
			Timeout:       exporterTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

func (r *exporterReader) read(time.Time) *SourceResult {
	resp, err := r.client.Get(r.url)
	if err != nil {
		return &SourceResult{Status: "no-answer", Detail: "nothing answers at " + r.url}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return &SourceResult{Status: "error", Detail: fmt.Sprintf("%s answered HTTP %d", r.url, resp.StatusCode)}
	}
	text, n, err := cmdMetrics(io.LimitReader(resp.Body, exporterMaxBytes))
	if err != nil {
		return &SourceResult{Status: "error", Detail: err.Error()}
	}
	if n == 0 {
		return &SourceResult{Status: "limited", Detail: "the exporter answers, but has no CMD metrics (cmd_*): is CMD's textfile collector on that machine?"}
	}
	raw, _ := json.Marshal(text)
	return &SourceResult{Status: "ok", Readings: map[string]json.RawMessage{"metrics": raw}}
}

// cmdMetrics keeps the samples of CMD's own metrics and drops comments and everything else.
func cmdMetrics(body io.Reader) (string, int, error) {
	var out bytes.Buffer
	n := 0
	sc := bufio.NewScanner(body)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if !strings.HasPrefix(line, exporterPrefix) {
			continue
		}
		if n++; n > exporterMaxLines {
			return "", 0, fmt.Errorf("more than %d CMD metrics — not taken", exporterMaxLines)
		}
		out.WriteString(line)
		out.WriteByte('\n')
	}
	if err := sc.Err(); err != nil {
		return "", 0, fmt.Errorf("the exporter's page could not be read: %v", err)
	}
	return out.String(), n, nil
}
