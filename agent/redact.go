package main

// Taking the identity out of a sample, because a sample is meant to be sent to somebody.
//
// The point of a captured sample (sample.go) is that a model CMD has never seen can be added without the
// iron in the room: somebody needs to see WHERE this vendor keeps the amps, the battery charge or the drive
// list. That is the shape of the answer, never the particulars — and the particulars are exactly what
// should not travel: serial numbers, asset tags, addresses, host names, the account somebody logs in with.
//
// So values are masked and keys are kept, and the mask says how long the value was: a reader can still see
// that this field held something and roughly what size, which is all that matters for finding the field.
// `--raw` turns the whole of this off for a sample nobody will send on.

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

// Keys whose value identifies a machine or a person rather than describing a model. Matched as substrings
// of the lower-cased key, so SerialNumber, Serial_Number and entPhysicalSerialNum all land.
var secretKeyParts = []string{
	"serial", "uuid", "assettag", "asset_tag", "asset tag",
	"macaddress", "mac_address", "physaddress", "durablename", "wwn",
	"ipv4", "ipv6", "ipaddress", "ip_address", "subnet", "gateway",
	"hostname", "host_name", "fqdn", "domainname",
	"password", "passwd", "token", "secret", "community", "credential",
	"location", "contact", "owner", "username", "user_name",
}

// Addresses hide in the middle of free text — a banner, a description, a dmidecode line — so they are
// matched by shape wherever they appear, not only as a field of their own.
var (
	ipv4Re = regexp.MustCompile(`\b(?:\d{1,3}\.){3}\d{1,3}\b`)
	macRe  = regexp.MustCompile(`(?i)\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b`)
)

// Labels of the text sources (dmidecode above all): "Serial Number: CZJ1234".
var secretLabelParts = []string{"serial", "uuid", "asset tag", "ip address", "mac address", "owner"}

// OIDs that hold identity rather than kind. A prefix covers a whole column of a table — one serial number
// per slot, one address per port.
var secretOIDPrefixes = []string{
	"1.3.6.1.2.1.1.4",           // sysContact
	"1.3.6.1.2.1.1.5",           // sysName
	"1.3.6.1.2.1.1.6",           // sysLocation
	"1.3.6.1.2.1.2.2.1.6",       // ifPhysAddress
	"1.3.6.1.2.1.4.20.1.1",      // ipAdEntAddr
	"1.3.6.1.2.1.47.1.1.1.1.11", // entPhysicalSerialNum
	"1.3.6.1.2.1.47.1.1.1.1.14", // entPhysicalAlias
	"1.3.6.1.2.1.47.1.1.1.1.15", // entPhysicalAssetID
}

func mask(v string) string {
	if v == "" {
		return ""
	}
	return fmt.Sprintf("<hidden, %d characters>", len([]rune(v)))
}

func keyIsSecret(key string) bool {
	k := strings.ToLower(key)
	for _, part := range secretKeyParts {
		if strings.Contains(k, part) {
			return true
		}
	}
	return false
}

// redactText masks the value after a label that names an identity, and any address anywhere in the rest.
// Indentation is kept: dmidecode output is read by eye, and its shape is half of what it says.
func redactText(text string) string {
	lines := strings.Split(text, "\n")
	for i, line := range lines {
		label, value, found := strings.Cut(line, ":")
		if found && labelIsSecret(label) && !isOwnNote(value) {
			lines[i] = label + ": " + mask(strings.TrimSpace(value))
			continue
		}
		lines[i] = redactAddresses(line)
	}
	return strings.Join(lines, "\n")
}

func labelIsSecret(label string) bool {
	l := strings.ToLower(strings.TrimSpace(label))
	for _, part := range secretLabelParts {
		if strings.Contains(l, part) {
			return true
		}
	}
	return false
}

// isOwnNote tells a value apart from a note this tool wrote itself — "<could not be read: permission
// denied>", "<endOfMibView>". Masking those would hide the one thing they say: that nothing was read. A
// device's own value never arrives in angle brackets.
func isOwnNote(value string) bool {
	v := strings.TrimSpace(value)
	return strings.HasPrefix(v, "<") && strings.HasSuffix(v, ">")
}

func redactAddresses(s string) string {
	s = macRe.ReplaceAllStringFunc(s, mask)
	return ipv4Re.ReplaceAllStringFunc(s, mask)
}

// redactJSON walks a parsed answer and masks the values of identity keys, whatever their depth. Numbers,
// booleans and the structure itself are left alone: a temperature reading or a slot count tells nobody
// anything, and the structure is the whole reason the sample exists.
func redactJSON(raw json.RawMessage) json.RawMessage {
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		// not JSON after all: treat it as text rather than pass it through unseen
		return json.RawMessage(mustJSON(redactText(string(raw))))
	}
	cleaned := redactValue("", parsed)
	return json.RawMessage(mustJSON(cleaned))
}

func redactValue(key string, v any) any {
	switch value := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(value))
		for k, inner := range value {
			out[k] = redactValue(k, inner)
		}
		return out
	case []any:
		out := make([]any, 0, len(value))
		for _, inner := range value {
			out = append(out, redactValue(key, inner))
		}
		return out
	case string:
		if keyIsSecret(key) {
			return mask(value)
		}
		return redactAddresses(value)
	default:
		return v
	}
}

func redactValues(values []NamedValue) []NamedValue {
	out := make([]NamedValue, 0, len(values))
	for _, v := range values {
		if oidIsSecret(v.OID) {
			out = append(out, NamedValue{OID: v.OID, Value: mask(v.Value)})
			continue
		}
		out = append(out, NamedValue{OID: v.OID, Value: redactAddresses(v.Value)})
	}
	return out
}

func oidIsSecret(oid string) bool {
	for _, prefix := range secretOIDPrefixes {
		if oid == prefix || strings.HasPrefix(oid, prefix+".") {
			return true
		}
	}
	return false
}

func mustJSON(v any) []byte {
	out, err := json.Marshal(v)
	if err != nil {
		return []byte(`"<could not be rendered>"`)
	}
	return out
}
