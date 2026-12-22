package main

import (
	"testing"
	"unsafe"
)

// The kernel takes these structures by their size: one byte off, and every request is "inappropriate ioctl".
func TestTheKernelsStructuresHaveTheirSize(t *testing.T) {
	if a, b, c := unsafe.Sizeof(ipmiReq{}), unsafe.Sizeof(ipmiRecv{}), unsafe.Sizeof(ipmiSysAddr{}); a != 40 || b != 48 || c != 8 {
		t.Fatalf("%d %d %d", a, b, c)
	}
	if send, take := uint32(ipmiSend), uint32(ipmiTake); send != 0x8028690d || take != 0xc030690b {
		t.Fatalf("%x %x", send, take)
	}
}
