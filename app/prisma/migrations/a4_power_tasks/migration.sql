-- Power at a site CMD cannot reach into.
--
-- The hub never opens a connection to a site: the agent calls out. So "switch that machine off" becomes a
-- row here, the site's collector picks it up on its next call, carries it out against the BMC and reports
-- back. The table is the channel and the journal at once — a finished row stays, because the question that
-- gets asked months later is "who stopped that machine", and only this answers it.
--
-- Two sides have to agree before an agent is handed such a row: the hub grants power to the agent
-- (agents.mayPower, from the invitation it enrolled with), and the machine's own administrator turns it on
-- locally. Either side alone leaves the agent report-only, which is what it is by default.
ALTER TABLE "agents" ADD COLUMN "mayPower" BOOLEAN NOT NULL DEFAULT false;

-- An invitation that grants power. Separate from "collector": reading a site is not the same as being able
-- to stop it, and an existing collector invitation must not silently gain the right.
ALTER TABLE "enrol_tokens" ADD COLUMN "power" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "power_tasks" (
  "id"          TEXT         NOT NULL,
  "siteId"      INTEGER,
  "collectorId" TEXT         NOT NULL,
  -- the address as the collector itself reported it: it refuses a target it does not already read
  "target"      TEXT         NOT NULL,
  -- what the person saw on screen when they asked
  "label"       TEXT         NOT NULL,
  "action"      TEXT         NOT NULL,
  "status"      TEXT         NOT NULL DEFAULT 'pending',
  "requestedBy" TEXT         NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- a row nobody picked up expires on its own: a power action that arrives late is worse than one that
  -- never arrives
  "expiresAt"   TIMESTAMP(3) NOT NULL,
  "takenAt"     TIMESTAMP(3),
  "finishedAt"  TIMESTAMP(3),
  -- how the agent proved itself when it took the row; the right of power rests on it
  "how"         TEXT,
  "detail"      TEXT,

  CONSTRAINT "power_tasks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "power_tasks_collectorId_status_idx" ON "power_tasks"("collectorId", "status");
CREATE INDEX "power_tasks_requestedAt_idx" ON "power_tasks"("requestedAt" DESC);

-- The site may be deleted without taking its journal with it; the collector may not — a row for an agent
-- that no longer exists could never be carried out and could never be explained either.
ALTER TABLE "power_tasks"
  ADD CONSTRAINT "power_tasks_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "power_tasks_collectorId_fkey" FOREIGN KEY ("collectorId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
