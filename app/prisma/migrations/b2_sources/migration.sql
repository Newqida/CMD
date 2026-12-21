-- Sources: what a site's collector reads over the network with a login typed on the site's page (a Proxmox host, a
-- switch). The secret is sealed to that collector's own key; the hub cannot open it.
ALTER TABLE "agents" ADD COLUMN "sourceKey" TEXT;
ALTER TABLE "agents" ADD COLUMN "sourceSeenAt" TIMESTAMP(3);

CREATE TABLE "sources" (
    "id" TEXT NOT NULL,
    "siteId" INTEGER NOT NULL,
    "collectorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT,
    "address" TEXT NOT NULL,
    "username" TEXT NOT NULL DEFAULT '',
    "secret" TEXT,
    "rev" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "detail" TEXT,
    "fingerprint" TEXT,
    "node" TEXT,
    "hostId" TEXT,
    "checkedAt" TIMESTAMP(3),
    "lastOkAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sources_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sources_siteId_kind_address_key" ON "sources"("siteId", "kind", "address");
CREATE INDEX "sources_collectorId_idx" ON "sources"("collectorId");
CREATE INDEX "sources_hostId_idx" ON "sources"("hostId");

ALTER TABLE "sources" ADD CONSTRAINT "sources_siteId_fkey"
    FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sources" ADD CONSTRAINT "sources_collectorId_fkey"
    FOREIGN KEY ("collectorId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sources" ADD CONSTRAINT "sources_hostId_fkey"
    FOREIGN KEY ("hostId") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
