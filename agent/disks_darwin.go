//go:build darwin

package main

var storcliPlaces, ssacliPlaces []string

func raidPorts() []string { return nil }
func raidName() string    { return "RAID" }

// A Mac has no RAID controller; its own disks are in the snapshot.
func diskReadings() []DiskReading { return nil }
