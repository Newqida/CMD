-- Equipment registry (docs/INVENTORY-PLAN.md): locations, racks, devices, interfaces, cables, components,
-- discoveries; change_logs gets actor and before/after for the registry journal. The legacy tables go:
-- nodes/services (CT/VM descriptions, unused — CT/VM come from Proxmox) and manual_devices (replaced by devices).
-- DropForeignKey
ALTER TABLE "services" DROP CONSTRAINT "services_nodeId_fkey";

-- AlterTable
ALTER TABLE "change_logs" ADD COLUMN     "actor" TEXT,
ADD COLUMN     "after" JSONB,
ADD COLUMN     "before" JSONB;

-- DropTable
DROP TABLE "nodes";

-- DropTable
DROP TABLE "services";

-- DropTable
DROP TABLE "manual_devices";

-- DropEnum
DROP TYPE "NodeType";

-- CreateTable
CREATE TABLE "locations" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'room',
    "parentId" INTEGER,
    "address" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "racks" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "locationId" INTEGER NOT NULL,
    "heightU" INTEGER NOT NULL DEFAULT 42,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "racks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" SERIAL NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'other',
    "status" TEXT NOT NULL DEFAULT 'active',
    "templateId" TEXT,
    "manufacturer" TEXT,
    "model" TEXT,
    "serial" TEXT,
    "assetTag" TEXT,
    "locationId" INTEGER,
    "rackId" INTEGER,
    "positionU" INTEGER,
    "face" TEXT,
    "monitored" BOOLEAN NOT NULL DEFAULT false,
    "metrics" JSONB,
    "layout" JSONB,
    "notes" TEXT,
    "tags" TEXT[],
    "manualFields" TEXT[],
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interfaces" (
    "id" SERIAL NOT NULL,
    "deviceId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'ethernet',
    "mac" TEXT,
    "ips" TEXT[],
    "vlan" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "interfaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cables" (
    "id" SERIAL NOT NULL,
    "aInterfaceId" INTEGER NOT NULL,
    "bInterfaceId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'copper',
    "label" TEXT,
    "lengthM" DOUBLE PRECISION,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "status" TEXT NOT NULL DEFAULT 'connected',
    "lastSeenAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "components" (
    "id" SERIAL NOT NULL,
    "deviceId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'disk',
    "slot" TEXT,
    "manufacturer" TEXT,
    "model" TEXT,
    "serial" TEXT,
    "wwn" TEXT,
    "sizeBytes" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "notes" TEXT,
    "manualFields" TEXT[],
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discoveries" (
    "id" SERIAL NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "matchedType" TEXT,
    "matchedId" INTEGER,
    "state" TEXT NOT NULL DEFAULT 'new',

    CONSTRAINT "discoveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "locations_slug_key" ON "locations"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "racks_locationId_name_key" ON "racks"("locationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "devices_slug_key" ON "devices"("slug");

-- CreateIndex
CREATE INDEX "devices_rackId_idx" ON "devices"("rackId");

-- CreateIndex
CREATE INDEX "devices_locationId_idx" ON "devices"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "interfaces_mac_key" ON "interfaces"("mac");

-- CreateIndex
CREATE UNIQUE INDEX "interfaces_deviceId_name_key" ON "interfaces"("deviceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "cables_aInterfaceId_bInterfaceId_key" ON "cables"("aInterfaceId", "bInterfaceId");

-- CreateIndex
CREATE INDEX "components_deviceId_idx" ON "components"("deviceId");

-- CreateIndex
CREATE INDEX "components_serial_idx" ON "components"("serial");

-- CreateIndex
CREATE UNIQUE INDEX "discoveries_source_kind_key_key" ON "discoveries"("source", "kind", "key");

-- CreateIndex
CREATE INDEX "change_logs_entityType_entityId_idx" ON "change_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "change_logs_createdAt_idx" ON "change_logs"("createdAt");

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "racks" ADD CONSTRAINT "racks_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_rackId_fkey" FOREIGN KEY ("rackId") REFERENCES "racks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interfaces" ADD CONSTRAINT "interfaces_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cables" ADD CONSTRAINT "cables_aInterfaceId_fkey" FOREIGN KEY ("aInterfaceId") REFERENCES "interfaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cables" ADD CONSTRAINT "cables_bInterfaceId_fkey" FOREIGN KEY ("bInterfaceId") REFERENCES "interfaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "components" ADD CONSTRAINT "components_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

