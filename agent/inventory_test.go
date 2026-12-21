package main

import "testing"

func TestIsContainer(t *testing.T) {
	for _, v := range []string{"lxc", "docker", "podman", "systemd-nspawn", "wsl"} {
		if !isContainer(v) {
			t.Errorf("%s sees its host's hardware and must be taken as a container", v)
		}
	}
	for _, v := range []string{"", "kvm", "vmware", "microsoft", "oracle"} {
		if isContainer(v) {
			t.Errorf("%q has hardware of its own and is not a container", v)
		}
	}
}
