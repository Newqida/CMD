//go:build linux

package main

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func TestHostFiguresComeFromTheKernel(t *testing.T) {
	oldSys, oldZfs := sysRoot, zfsRoot
	sysRoot, zfsRoot = filepath.Join(t.TempDir(), "sys"), filepath.Join(t.TempDir(), "zfs")
	defer func() { sysRoot, zfsRoot = oldSys, oldZfs }()
	if hostFigures() != nil {
		t.Fatal("figures out of nothing")
	}
	put := func(root, path, text string) {
		t.Helper()
		full := filepath.Join(root, path)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for path, text := range map[string]string{
		"devices/system/cpu/cpu10/cpuidle/state0/time":         "5\n",
		"devices/system/cpu/cpu2/cpuidle/state0/time":          "100\n",
		"devices/system/cpu/cpu2/cpuidle/state1/time":          "23\n",
		"devices/system/cpu/cpufreq/boost":                     "1\n",
		"devices/platform/coretemp.1/hwmon/hwmon0/name":        "coretemp\n",
		"devices/platform/coretemp.1/hwmon/hwmon0/temp2_input": "41000\n",
		"devices/platform/coretemp.1/hwmon/hwmon0/temp2_label": "Core 0\n",
		"block/sdb/stat":   "10 0 8 1 20 0 16 1 0 1 1\n",
		"block/loop0/stat": "10 0 8 1 20 0 16 1 0 1 1\n",
	} {
		put(sysRoot, path, text)
	}
	page := make([]byte, 572)
	page[1] = 0x89
	word := func(n int, v uint16) { binary.LittleEndian.PutUint16(page[60+2*n:], v) }
	word(222, 0x107f)
	word(217, 5400)
	word(168, 3)
	put(sysRoot, "block/sdb/device/vpd_pg89", string(page))
	chip := filepath.Join(sysRoot, "devices/platform/coretemp.1")
	_ = os.Symlink(chip, filepath.Join(chip, "hwmon/hwmon0/device"))
	_ = os.MkdirAll(filepath.Join(sysRoot, "class/hwmon"), 0o755)
	_ = os.Symlink(filepath.Join(chip, "hwmon/hwmon0"), filepath.Join(sysRoot, "class/hwmon/hwmon0"))
	put(zfsRoot, "tank/objset-0x36", "37 1 0x01 7 2160 1 2\nname type data\ndataset_name 7 tank/data\nwrites 4 3\nnwritten 4 300\nreads 4 2\nnread 4 200\n")
	put(zfsRoot, "tank/state", "ONLINE\n")

	f := hostFigures()
	if f == nil || len(f.CPUs) != 2 || f.CPUs[0] != (CPUIdle{2, 123}) || f.CPUs[1] != (CPUIdle{10, 5}) {
		t.Fatalf("threads: %+v", f)
	}
	if len(f.Temps) != 1 || f.Temps[0] != (HostTemp{"platform_coretemp_1", "coretemp", "temp2", "Core 0", 41}) {
		t.Errorf("temperatures: %+v", f.Temps)
	}
	if len(f.Disks) != 1 || f.Disks[0] != (DiskIO{"sdb", 10, 4096, 20, 8192, "SATA 3.1", 5400, "2.5 inches"}) {
		t.Errorf("disks: %+v", f.Disks)
	}
	if len(f.Datasets) != 1 || f.Datasets[0] != (DatasetIO{"tank", "tank/data", 2, 200, 3, 300}) {
		t.Errorf("datasets: %+v", f.Datasets)
	}
}
