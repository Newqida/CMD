//go:build !linux

package main

func localBMC() bool { return false }

func ipmiOpenLocal() (ipmiTalk, error) {
	return nil, &sourceError{"no-answer", "the controller of this machine is read over the network here"}
}
