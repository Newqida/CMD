package main

// The boxes disks stand in, as SCSI enclosure services describe them: the server's own backplane, and a shelf on a
// cable. This is the only place that says WHICH bay a disk is in — and whether it is in the server at all.

type Enclosure struct {
	ID     string `json:"id"` // the enclosure's logical identifier; empty when it has none of its own
	Vendor string `json:"vendor"`
	Model  string `json:"model"`
	Bays   []Bay  `json:"bays"`
}

// Bay is one place for a disk. At counts from zero in the order the box numbers its bays, because the numbers
// themselves start at 0 on one make and at 1 on another, and the drawing knows which.
type Bay struct {
	At      int    `json:"at"`
	Present bool   `json:"present"`
	Disk    string `json:"disk,omitempty"` // the kernel's name; empty for a disk hidden behind a RAID controller
}
