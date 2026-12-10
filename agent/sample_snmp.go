package main

// A sample of what an SNMP box says: the standard trees, plus the vendor's own.
//
// CMD asks a box four questions (snmp.go) because that is all it needs to name it. A UPS's battery charge, a
// PDU's amps per outlet and a switch's port list live in a vendor tree whose numbers differ per vendor — and
// the box itself says which one that is, in sysObjectID. So: walk what the standards define, read the
// enterprise number out of the answer, and walk that too.

import (
	"fmt"
	"strings"
)

// The trees worth having from any manageable box, each with the reason it is here.
var snmpSampleTrees = []struct {
	name string
	oid  []int
}{
	{"system (RFC 1213) — what the box says it is", []int{1, 3, 6, 1, 2, 1, 1}},
	{"interfaces (IF-MIB) — ports and their state", []int{1, 3, 6, 1, 2, 1, 2, 2, 1}},
	{"entity (ENTITY-MIB) — slots, modules, serials: where a switch keeps its parts", []int{1, 3, 6, 1, 2, 1, 47, 1, 1, 1}},
	{"UPS (RFC 1628) — battery, load, input: a UPS that implements the standard", []int{1, 3, 6, 1, 2, 1, 33}},
}

func snmpSample(host, community string) []SampleSource {
	sources := []SampleSource{}
	for _, tree := range snmpSampleTrees {
		sources = append(sources, walkInto(host, community, tree.name, tree.oid, walkSubtreeCap))
	}

	// The box's own tree. sysObjectID is an OID under 1.3.6.1.4.1.<vendor>, and that vendor subtree is
	// where everything a standard does not cover ends up. Without it a sample of a PDU says nothing about
	// amps at all.
	values, err := snmpGet(host, community, [][]int{oidSysObjectID})
	if err != nil || len(values) == 0 || values[0] == "" {
		sources = append(sources, missingSource("vendor tree (1.3.6.1.4.1.x)", "the box did not say which tree is its own (no sysObjectID)"))
		return sources
	}
	enterprise, err := vendorTree(values[0])
	if err != nil {
		sources = append(sources, missingSource("vendor tree (1.3.6.1.4.1.x)", err.Error()))
		return sources
	}
	name := fmt.Sprintf("vendor tree %s — from sysObjectID %s", oidString(enterprise), values[0])
	sources = append(sources, walkInto(host, community, name, enterprise, walkMaxValues-countValues(sources)))
	return sources
}

func walkInto(host, community, name string, oid []int, cap int) SampleSource {
	if cap <= 0 {
		return missingSource(name, "the sample was already at its limit when this tree came up")
	}
	values, err := snmpWalk(host, community, oid, cap)
	switch {
	case err != nil && len(values) == 0:
		return failedSource(name, err)
	case len(values) == 0:
		return emptySource(name)
	}
	source := okSource(name)
	source.Values = values
	if len(values) >= cap {
		source.Note = fmt.Sprintf("cut at %d values — the tree is larger than a sample needs", cap)
	}
	return source
}

// vendorTree turns a sysObjectID into the enterprise subtree to walk: 1.3.6.1.4.1.<vendor>, no deeper. One
// level is deliberate — a vendor puts its readings beside its product branch, not under it.
func vendorTree(sysObjectID string) ([]int, error) {
	const prefix = "1.3.6.1.4.1."
	trimmed := strings.TrimPrefix(strings.TrimPrefix(sysObjectID, "."), prefix)
	if trimmed == sysObjectID {
		return nil, fmt.Errorf("sysObjectID %s is not under %sx", sysObjectID, prefix)
	}
	first, _, _ := strings.Cut(trimmed, ".")
	oid, err := oidInts(prefix + first)
	if err != nil {
		return nil, fmt.Errorf("sysObjectID %s could not be read", sysObjectID)
	}
	return oid, nil
}

func countValues(sources []SampleSource) int {
	n := 0
	for _, s := range sources {
		n += len(s.Values)
	}
	return n
}
