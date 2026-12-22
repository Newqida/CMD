package main

// The server's own management controller, asked from inside: through the kernel's IPMI driver (/dev/ipmi0), the way
// `ipmitool -I open` does it. No address, no login, no network — whoever is root on a server already may. The answers
// are the same as over the network, so everything above (sensors, the maker, the fans) is shared with ipmi.go.

import (
	"errors"
	"os"
	"os/exec"
	"runtime"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var ipmiDevices = []string{"/dev/ipmi0", "/dev/ipmi/0", "/dev/ipmidev/0"}

// The structures of linux/ipmi.h, as they lie on a 64-bit machine.
type ipmiMsg struct {
	netFn, cmd byte
	size       uint16
	_          uint32
	data       *byte
}
type ipmiSysAddr struct {
	kind    int32
	channel int16
	lun     byte
	_       byte
}
type ipmiReq struct {
	addr     *ipmiSysAddr
	addrSize uint32
	_        uint32
	id       int64
	msg      ipmiMsg
}
type ipmiRecv struct {
	kind     int32
	_        uint32
	addr     *ipmiSysAddr
	addrSize uint32
	_        uint32
	id       int64
	msg      ipmiMsg
}

const (
	ipmiSend     = 2<<30 | 40<<16 | 'i'<<8 | 13 // IPMICTL_SEND_COMMAND
	ipmiTake     = 3<<30 | 48<<16 | 'i'<<8 | 11 // IPMICTL_RECEIVE_MSG_TRUNC
	ipmiSysKind  = 0x0c                         // the system interface
	ipmiSysChan  = 0x0f
	ipmiSelfWait = 8 * time.Second
)

type ipmiLocal struct {
	fd int
	id int64
}

// localBMC says whether this machine has a controller of its own to ask: iron with the driver loaded.
func localBMC() bool {
	localOnce.Do(func() {
		localHas = (runtime.GOARCH == "amd64" || runtime.GOARCH == "arm64") && virtKind() == "" && localBMCDevice() != ""
	})
	return localHas
}

var (
	localOnce sync.Once // hardware does not come and go while this runs, and the question is asked every few seconds
	localHas  bool
)

func localBMCDevice() string {
	for try := 0; try < 2; try++ {
		for _, d := range ipmiDevices {
			if _, err := os.Stat(d); err == nil {
				return d
			}
		}
		// the driver is loaded on demand; on a machine without a controller this does nothing
		if modprobe, err := exec.LookPath("modprobe"); err == nil && try == 0 {
			_ = exec.Command(modprobe, "ipmi_devintf").Run()
			_ = exec.Command(modprobe, "ipmi_si").Run()
		}
	}
	return ""
}

func ipmiOpenLocal() (ipmiTalk, error) {
	path := localBMCDevice()
	if path == "" {
		return nil, &sourceError{"no-answer", "this machine has no management controller the system can reach (/dev/ipmi0)"}
	}
	fd, err := syscall.Open(path, syscall.O_RDWR|syscall.O_NONBLOCK|syscall.O_CLOEXEC, 0)
	if err != nil {
		return nil, &sourceError{"no-rights", path + ": " + err.Error()}
	}
	return &ipmiLocal{fd: fd}, nil
}

func (s *ipmiLocal) close() { _ = syscall.Close(s.fd) }

func (s *ipmiLocal) ioctl(op uintptr, arg unsafe.Pointer) error {
	if _, _, no := syscall.Syscall(syscall.SYS_IOCTL, uintptr(s.fd), op, uintptr(arg)); no != 0 {
		return no
	}
	return nil
}

func (s *ipmiLocal) ask(netFn, cmd byte, data ...byte) ([]byte, error) {
	s.id++
	to := &ipmiSysAddr{kind: ipmiSysKind, channel: ipmiSysChan}
	req := &ipmiReq{addr: to, addrSize: uint32(unsafe.Sizeof(*to)), id: s.id, msg: ipmiMsg{netFn: netFn, cmd: cmd, size: uint16(len(data))}}
	if len(data) > 0 {
		req.msg.data = &data[0]
	}
	if err := s.ioctl(ipmiSend, unsafe.Pointer(req)); err != nil {
		return nil, &sourceError{"no-answer", "the controller did not take a request: " + err.Error()}
	}
	runtime.KeepAlive(data)
	buf := make([]byte, 272)
	for until := time.Now().Add(ipmiSelfWait); time.Now().Before(until); {
		from := &ipmiSysAddr{}
		got := &ipmiRecv{addr: from, addrSize: uint32(unsafe.Sizeof(*from)), msg: ipmiMsg{size: uint16(len(buf)), data: &buf[0]}}
		err := s.ioctl(ipmiTake, unsafe.Pointer(got))
		if errors.Is(err, syscall.EAGAIN) || errors.Is(err, syscall.EINTR) {
			time.Sleep(3 * time.Millisecond)
			continue
		}
		if err != nil {
			return nil, &sourceError{"no-answer", "the controller did not answer: " + err.Error()}
		}
		runtime.KeepAlive(buf)
		n := int(got.msg.size)
		// the answer to an older request that came too late is nobody's
		if got.id != s.id || got.msg.cmd != cmd || n < 1 || n > len(buf) {
			continue
		}
		if buf[0] != 0 {
			return nil, &ipmiRefusal{buf[0]}
		}
		return append([]byte{}, buf[1:n]...), nil
	}
	return nil, &sourceError{"no-answer", "the controller did not answer in time"}
}
