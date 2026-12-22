package main

import (
	"os/exec"
	"strconv"
	"strings"
)

// parts of this machine; a virtual one is made of nothing that can be replaced.
func parts() []Part {
	if virtKind() != "" {
		return nil
	}
	if path, err := exec.LookPath("dmidecode"); err == nil {
		if out, err := exec.Command(path, "-t", "4", "-t", "17", "-t", "39").Output(); err == nil {
			if list := parseParts(string(out)); len(list) > 0 {
				return list
			}
		}
	}
	return cpusOf(readFile("/proc/cpuinfo"))
}

// cpusOf counts the processors the kernel sees, where the firmware cannot be asked.
func cpusOf(info string) []Part {
	list, seen, model := []Part{}, map[string]bool{}, ""
	for _, line := range strings.Split(info, "\n") {
		k, v, _ := strings.Cut(line, ":")
		switch v = strings.TrimSpace(v); strings.TrimSpace(k) {
		case "model name":
			model = v
		case "physical id":
			n, err := strconv.Atoi(v)
			if err == nil && !seen[v] && model != "" {
				seen[v] = true
				list = append(list, Part{Kind: "cpu", Slot: "CPU" + strconv.Itoa(n+1), Model: partText(model)})
			}
		}
	}
	return list
}
