-- A collector: one agent that reports several machines of its site.
--
-- Why the agents table and not one of its own: a collected host is a server like any other everywhere in
-- CMD — on the map, in the server list, in the registry's discovery — and only its way in differs. A row
-- with no token cannot authenticate (nothing matches it), so being listed here gives a host no rights.

-- a collected host has no token of its own: it never calls CMD, something else reports it
ALTER TABLE "agents" ALTER COLUMN "tokenHash" DROP NOT NULL;

-- may this agent report machines other than itself
ALTER TABLE "agents" ADD COLUMN "isCollector" BOOLEAN NOT NULL DEFAULT false;

-- who reports this host, when it does not report itself; removing the collector removes what only it knew
ALTER TABLE "agents" ADD COLUMN "collectorId" TEXT;
ALTER TABLE "agents" ADD CONSTRAINT "agents_collectorId_fkey"
  FOREIGN KEY ("collectorId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "agents_collectorId_idx" ON "agents"("collectorId");

-- an invitation that enrols a collector rather than a plain server
ALTER TABLE "enrol_tokens" ADD COLUMN "collector" BOOLEAN NOT NULL DEFAULT false;
