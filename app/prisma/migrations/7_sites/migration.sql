-- Sites: one CMD may look after several objects. Everything that exists today belongs to the site CMD was
-- installed for, which is created here and marked as the default.
CREATE TABLE "sites" (
  "id" SERIAL NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "notes" TEXT,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sites_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sites_slug_key" ON "sites"("slug");

CREATE TABLE "connections" (
  "id" SERIAL NOT NULL,
  "siteId" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "options" JSONB,
  "secret" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "connections_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "connections_siteId_kind_name_key" ON "connections"("siteId", "kind", "name");
ALTER TABLE "connections" ADD CONSTRAINT "connections_siteId_fkey"
  FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "user_access" (
  "id" SERIAL NOT NULL,
  "userId" TEXT NOT NULL,
  "siteId" INTEGER,
  "deviceId" INTEGER,
  "control" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_access_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_access_userId_siteId_deviceId_key" ON "user_access"("userId", "siteId", "deviceId");
ALTER TABLE "user_access" ADD CONSTRAINT "user_access_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_access" ADD CONSTRAINT "user_access_siteId_fkey"
  FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_access" ADD CONSTRAINT "user_access_deviceId_fkey"
  FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "locations" ADD COLUMN "siteId" INTEGER;
ALTER TABLE "locations" ADD CONSTRAINT "locations_siteId_fkey"
  FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "devices" ADD COLUMN "siteId" INTEGER;
ALTER TABLE "devices" ADD CONSTRAINT "devices_siteId_fkey"
  FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "agents" ADD COLUMN "siteRefId" INTEGER;
ALTER TABLE "agents" ADD CONSTRAINT "agents_siteRefId_fkey"
  FOREIGN KEY ("siteRefId") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- the site this installation already looks after, so nothing is left without one
INSERT INTO "sites" ("slug", "name", "isDefault", "updatedAt") VALUES ('default', 'CMD', true, CURRENT_TIMESTAMP);
UPDATE "locations" SET "siteId" = (SELECT "id" FROM "sites" WHERE "isDefault") WHERE "siteId" IS NULL;
UPDATE "devices"   SET "siteId" = (SELECT "id" FROM "sites" WHERE "isDefault") WHERE "siteId" IS NULL;
UPDATE "agents"    SET "siteRefId" = (SELECT "id" FROM "sites" WHERE "isDefault") WHERE "siteRefId" IS NULL;
