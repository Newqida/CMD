-- Clients: who the sites belong to.
--
-- A layer above the site, not inside it: one CMD may look after the sites of several clients, and then every
-- site says whose it is. Nothing becomes required — a site without a client stays normal, which is what an
-- installation looking after its own iron has.
CREATE TABLE "clients" (
  "id"        SERIAL       NOT NULL,
  "slug"      TEXT         NOT NULL,
  "name"      TEXT         NOT NULL,
  "notes"     TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "clients_slug_key" ON "clients"("slug");

ALTER TABLE "sites" ADD COLUMN "clientId" INTEGER;
ALTER TABLE "sites" ADD CONSTRAINT "sites_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "sites_clientId_idx" ON "sites"("clientId");
