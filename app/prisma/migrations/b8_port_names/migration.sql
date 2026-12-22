-- A port is called by one standard (lib/portNames.ts): wan, lan1, eth1. What the system on the machine calls it (eno1,
-- nic0, "Ethernet 2") is kept beside: the agent speaks of the port by that name.
ALTER TABLE "interfaces" ADD COLUMN "systemName" TEXT;
