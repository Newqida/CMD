//go:build linux

package main

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

var (
	sysRoot = "/sys"
	zfsRoot = "/proc/spl/kstat/zfs"
)

const (
	hostMaxCPUs     = 1024
	hostMaxTemps    = 256
	hostMaxDisks    = 256
	hostMaxDatasets = 500
)

// hostFigures reads the host's kernel. Whatever is not there is left out: a kernel without idle states, a machine
// without sensors, a host without ZFS.
func hostFigures() *HostFigures {
	f := &HostFigures{CPUs: idleTimes(), Temps: hostTemps(), Disks: diskCounters(), Datasets: datasetCounters()}
	if len(f.CPUs)+len(f.Temps)+len(f.Disks)+len(f.Datasets) == 0 {
		return nil
	}
	return f
}

func trailing(name, prefix string) (int, bool) {
	n, err := strconv.Atoi(strings.TrimPrefix(name, prefix))
	return n, err == nil && strings.HasPrefix(name, prefix)
}

func readCount(path string) (uint64, bool) {
	n, err := strconv.ParseUint(readFile(path), 10, 64)
	return n, err == nil
}

// idleTimes adds up the time each thread spent in its idle states. A container's own /proc/stat shows only the
// threads the container was given; this shows them all.
func idleTimes() []CPUIdle {
	base := filepath.Join(sysRoot, "devices/system/cpu")
	entries, _ := os.ReadDir(base)
	out := []CPUIdle{}
	for _, e := range entries {
		n, ok := trailing(e.Name(), "cpu")
		if !ok || len(out) >= hostMaxCPUs {
			continue
		}
		states, _ := filepath.Glob(filepath.Join(base, e.Name(), "cpuidle/state*/time"))
		total, seen := uint64(0), false
		for _, s := range states {
			if us, ok := readCount(s); ok {
				total, seen = total+us, true
			}
		}
		if seen {
			out = append(out, CPUIdle{CPU: n, IdleUs: total})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CPU < out[j].CPU })
	return out
}

var notInName = regexp.MustCompile(`[^a-z0-9]+`)

func cleanName(s string) string {
	return strings.Trim(notInName.ReplaceAllString(strings.ToLower(s), "_"), "_")
}

// chipName calls a chip by the place it has in the machine, the way node_exporter does (platform_coretemp_0): the
// number of a hwmon directory may change with every start.
func chipName(dir string) string {
	if at, err := filepath.EvalSymlinks(filepath.Join(dir, "device")); err == nil {
		if name := cleanName(filepath.Base(at)); name != "" {
			return cleanName(filepath.Base(filepath.Dir(at))) + "_" + name
		}
	}
	return cleanName(filepath.Base(dir))
}

func hostTemps() []HostTemp {
	chips, _ := filepath.Glob(filepath.Join(sysRoot, "class/hwmon/hwmon*"))
	out := []HostTemp{}
	for _, dir := range chips {
		inputs, _ := filepath.Glob(filepath.Join(dir, "temp*_input"))
		for _, in := range inputs {
			milli, err := strconv.ParseFloat(readFile(in), 64)
			if err != nil || len(out) >= hostMaxTemps {
				continue // a sensor that is not wired answers with an error
			}
			sensor := strings.TrimSuffix(filepath.Base(in), "_input")
			out = append(out, HostTemp{
				Chip: chipName(dir), Name: readFile(filepath.Join(dir, "name")), Sensor: sensor,
				Label: readFile(filepath.Join(dir, sensor+"_label")), Celsius: milli / 1000,
			})
		}
	}
	return out
}

// real disks only: what is made of them (dm, md, loop, zvol) would count every byte twice
var diskName = regexp.MustCompile(`^(sd[a-z]+|hd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$`)

func diskCounters() []DiskIO {
	base := filepath.Join(sysRoot, "block")
	entries, _ := os.ReadDir(base)
	out := []DiskIO{}
	for _, e := range entries {
		if !diskName.MatchString(e.Name()) || len(out) >= hostMaxDisks {
			continue
		}
		// reads, merged, sectors, ms, writes, merged, sectors, ms, …; a sector here is 512 bytes, whatever the disk's
		f := strings.Fields(readFile(filepath.Join(base, e.Name(), "stat")))
		if len(f) < 8 {
			continue
		}
		n := func(i int) uint64 { v, _ := strconv.ParseUint(f[i], 10, 64); return v }
		d := DiskIO{Name: e.Name(), Reads: n(0), ReadBytes: n(2) * 512, Writes: n(4), WriteBytes: n(6) * 512}
		if page, err := os.ReadFile(filepath.Join(base, e.Name(), "device/vpd_pg89")); err == nil {
			ataInformation(page, &d)
		}
		out = append(out, d)
	}
	return out
}

func datasetCounters() []DatasetIO {
	files, _ := filepath.Glob(filepath.Join(zfsRoot, "*", "objset-*"))
	out := []DatasetIO{}
	for _, file := range files {
		if len(out) >= hostMaxDatasets {
			break
		}
		d := DatasetIO{Pool: filepath.Base(filepath.Dir(file))}
		for _, line := range strings.Split(readFile(file), "\n") {
			f := strings.Fields(line)
			if len(f) < 3 {
				continue
			}
			v, _ := strconv.ParseUint(f[2], 10, 64)
			switch f[0] {
			case "dataset_name":
				d.Dataset = strings.Join(f[2:], " ")
			case "reads":
				d.Reads = v
			case "nread":
				d.ReadBytes = v
			case "writes":
				d.Writes = v
			case "nwritten":
				d.WriteBytes = v
			}
		}
		if d.Dataset != "" {
			out = append(out, d)
		}
	}
	return out
}
