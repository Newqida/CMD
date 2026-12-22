package main

import "testing"

func TestProcessorsOfTheKernel(t *testing.T) {
	got := cpusOf("processor\t: 0\nmodel name\t: Xeon X5670\nphysical id\t: 1\n\nprocessor\t: 1\nmodel name\t: Xeon X5670\nphysical id\t: 0\n\nprocessor\t: 2\nmodel name\t: Xeon X5670\nphysical id\t: 1\n")
	if len(got) != 2 || got[0].Slot != "CPU2" || got[1].Model != "Xeon X5670" {
		t.Errorf("%+v", got)
	}
}
