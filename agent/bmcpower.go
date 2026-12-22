package main

// Turning a server on, off or restarting it through its management controller, for the one moment nothing else can: the
// server is down, and the agent and the tunnel on it are down with it.
//
//   - an admin asks for it in CMD, on the page of that very server, and confirms it by name; or turned on there that a
//     server found switched off is switched on again. Each asking is carried out once;
//   - the administrator of THIS machine did not forbid it: `cmd-agent bmc-power off` (allow.go);
//   - only a controller this collector already reads, with the login it reads it with. That user needs the right to
//     control power; one that may only look is told so.

import (
	"errors"
	"slices"
	"strings"
	"time"
)

const bmcPowerSetting = "CMD_AGENT_BMC_POWER"

// BMCPowerWish: on; off and restart ask the operating system first; force does not ask — for a server that hangs.
type BMCPowerWish struct {
	ID     string `json:"id"`
	Action string `json:"action"`
}

// BMCPowerReport says what came of it. State: done / not-allowed / refused / unsupported / error.
type BMCPowerReport struct {
	ID     string `json:"id"`
	State  string `json:"state"`
	Detail string `json:"detail,omitempty"`
}

// what each action is called: in Redfish, the first one the controller knows; over IPMI, chassis control
var (
	redfishPower = map[string][]string{
		"on": {"On", "ForceOn"}, "off": {"GracefulShutdown"}, "restart": {"GracefulRestart"}, "force": {"ForceRestart", "PowerCycle"},
	}
	ipmiPower = map[string]byte{"on": 0x01, "off": 0x05, "force": 0x03}
)

func (r *bmcReader) setPowerWish(w *BMCPowerWish) { r.powerWish.Store(w) }

// setRest: the server tells of itself from inside, and its controller is only looked at now and then.
func (r *bmcReader) setRest(rest bool) { r.rest.Store(rest) }

// tendPower carries out what is asked, once per asking and before the readings: they take long, and may fail.
func (r *bmcReader) tendPower() *BMCPowerReport {
	w := r.powerWish.Load()
	if w == nil {
		return nil
	}
	if r.powerDone == nil || r.powerDone.ID != w.ID {
		done := BMCPowerReport{State: "done"}
		if !allowedHere(r.cfg, bmcPowerSetting) {
			done.State = "not-allowed"
		} else if err := r.power(w.Action); err != nil {
			done.State, done.Detail = "error", err.Error()
			var known *sourceError
			var no *ipmiRefusal
			var own *setError
			switch {
			case errors.As(err, &own):
				done.State, done.Detail = own.state, own.detail
			case errors.As(err, &known):
				done.Detail = known.detail
				if known.status == "no-rights" || known.status == "wrong-login" {
					done.State = "refused"
				}
			case errors.As(err, &no):
				done.State = "refused"
			}
		}
		done.ID = w.ID
		r.powerDone = &done
	}
	return r.powerDone
}

func (r *bmcReader) power(action string) error {
	names := redfishPower[action]
	if names == nil || r.local {
		return &setError{"unsupported", "not an action of a controller"}
	}
	has, err := r.hasRedfish()
	if err != nil {
		return err
	}
	if !has {
		c, ok := ipmiPower[action]
		if !ok {
			return &setError{"unsupported", "this controller cannot ask the system to restart, only restart the machine itself"}
		}
		_, err := r.ipmiAct([]byte{0x00, 0x02, c})
		return err
	}
	path, sys, err := r.system()
	if err != nil {
		return err
	}
	reset := sys.Actions.Reset
	if reset.Target == "" {
		reset.Target = path + "/Actions/ComputerSystem.Reset"
	}
	name := names[0]
	for _, n := range names {
		if slices.Contains(reset.Types, n) {
			name = n
			break
		}
	}
	return r.change("POST", reset.Target, map[string]string{"ResetType": name}, "this user may not control the power of the server")
}

// system is the first server the controller knows, which on anything but a blade chassis is the only one.
func (r *bmcReader) system() (string, *redfishSystem, error) {
	if r.systemPath == "" {
		var systems redfishCollection
		if found, err := r.get("/redfish/v1/Systems", true, &systems); err != nil {
			return "", nil, err
		} else if !found || len(systems.Members) == 0 {
			return "", nil, &sourceError{"error", "the controller lists no server"}
		}
		r.systemPath = strings.TrimSuffix(systems.Members[0].ID, "/")
	}
	var sys redfishSystem
	if found, err := r.get(r.systemPath, true, &sys); err != nil {
		return "", nil, err
	} else if !found {
		r.systemPath = ""
		return "", nil, &sourceError{"no-answer", "the controller did not show its server"}
	}
	return r.systemPath, &sys, nil
}

// ── how often a source is asked ──

const (
	restInterval = 10 * time.Minute // a controller that is only kept in reserve
	failedMost   = time.Minute      // the longest pause after failures, while the source is needed
)

// pauseAfter is how long a source that failed is left alone: longer each time, so a controller at the end of a bad line
// is not buried under questions it cannot answer.
func pauseAfter(failures int, rest bool) time.Duration {
	most := failedMost
	if rest {
		most = restInterval
	}
	d := sourceRetry
	for i := 1; i < failures && d < most; i++ {
		d *= 2
	}
	return min(d, most)
}
