-- The iron a server runs on, as its firmware describes it: the chassis serial and the SMBIOS UUID.
--
-- Two things in the platform plan need this. First, nobody should have to type CMD_DEVICE by hand: a server
-- whose serial is already in the registry binds itself to that device, and from then on its disks and cards
-- land on the right device instead of proposing a new one. Second, the same iron turning up under a second
-- name should be noticed rather than quietly becoming a second server.
--
-- Deliberately NOT unique. A badly cloned virtual machine can carry its template's UUID, and a unique index
-- would then refuse the enrolment of a real machine. A duplicate is shown to a person instead; refusing to
-- let a server report at all is the one outcome worse than a duplicate.
ALTER TABLE "agents"
  ADD COLUMN "chassisSerial" TEXT,
  ADD COLUMN "chassisUuid"   TEXT;

-- how the lookup runs: "which server is this serial" and "is this UUID already known"
CREATE INDEX "agents_chassisSerial_idx" ON "agents"("chassisSerial");
CREATE INDEX "agents_chassisUuid_idx" ON "agents"("chassisUuid");
