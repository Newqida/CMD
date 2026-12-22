-- One thing asked of a machine a collector reads: a port of a switch changed, a server turned on through its iDRAC / iLO
-- (lib/sourceTasks.ts). The collector takes it with its next round and says what came of it.
CREATE TABLE "source_tasks" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "port" INTEGER,
    "ask" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "detail" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneAt" TIMESTAMP(3),
    CONSTRAINT "source_tasks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "source_tasks_sourceId_createdAt_idx" ON "source_tasks"("sourceId", "createdAt");
ALTER TABLE "source_tasks" ADD CONSTRAINT "source_tasks_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- snmp: the login may also change ports; bmc: turn the server on by itself when it is found switched off
ALTER TABLE "sources" ADD COLUMN "canWrite" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "sources" ADD COLUMN "autoOn" BOOLEAN NOT NULL DEFAULT false;

-- A box narrower than the rack stands anywhere on its shelf, to the millimetre, not only at a quarter of it.
ALTER TABLE "devices" RENAME COLUMN "rackSlot" TO "rackMm";
-- a box at the third quarter with nobody at the fourth moves a little to the right: the one before it may be wider than two
UPDATE "devices" d SET "rackMm" = CASE
    WHEN d."rackMm" = 2 AND NOT EXISTS (SELECT 1 FROM "devices" o WHERE o."rackId" = d."rackId" AND o."positionU" = d."positionU" AND o."rackMm" = 3) THEN 240
    ELSE d."rackMm" * 110 END
WHERE d."rackMm" IS NOT NULL;
