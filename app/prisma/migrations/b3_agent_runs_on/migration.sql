-- A CT or a VM with an agent in it (the hub itself, a collector) shows inside its host. On Proxmox the host is
-- found by MAC; elsewhere (VMware, Hyper-V, plain KVM) an admin says it on the server's page.
ALTER TABLE "agents" ADD COLUMN "runsOnId" TEXT;
