-- CMD's own backups (lib/backupPlans.ts): plans, what came of each, and every copy ever seen — for the calendar of a year.
-- CreateTable
CREATE TABLE "backup_plans" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "hostId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "vmids" INTEGER[],
    "storage" TEXT NOT NULL DEFAULT '',
    "mode" TEXT NOT NULL DEFAULT 'snapshot',
    "days" INTEGER[],
    "at" TEXT NOT NULL,
    "tz" TEXT NOT NULL,
    "keep" INTEGER NOT NULL DEFAULT 3,
    "slotAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "backup_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_runs" (
    "id" TEXT NOT NULL,
    "planId" TEXT,
    "kind" TEXT NOT NULL,
    "hostId" TEXT,
    "sourceId" TEXT,
    "vmid" INTEGER,
    "guest" TEXT,
    "storage" TEXT NOT NULL DEFAULT '',
    "mode" TEXT NOT NULL DEFAULT 'snapshot',
    "keep" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "task" TEXT,
    "detail" TEXT,
    "size" BIGINT,
    "removed" INTEGER NOT NULL DEFAULT 0,
    "by" TEXT,
    "handedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_copies" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "hostId" TEXT,
    "vmid" INTEGER,
    "guest" TEXT,
    "storage" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "size" BIGINT NOT NULL,
    "madeAt" TIMESTAMP(3) NOT NULL,
    "own" BOOLEAN NOT NULL DEFAULT false,
    "protected" BOOLEAN NOT NULL DEFAULT false,
    "goneAt" TIMESTAMP(3),

    CONSTRAINT "backup_copies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backup_plans_hostId_idx" ON "backup_plans"("hostId");

-- CreateIndex
CREATE INDEX "backup_runs_state_idx" ON "backup_runs"("state");

-- CreateIndex
CREATE INDEX "backup_runs_createdAt_idx" ON "backup_runs"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "backup_runs_planId_idx" ON "backup_runs"("planId");

-- CreateIndex
CREATE INDEX "backup_copies_madeAt_idx" ON "backup_copies"("madeAt" DESC);

-- CreateIndex
CREATE INDEX "backup_copies_hostId_idx" ON "backup_copies"("hostId");

-- AddForeignKey
ALTER TABLE "backup_plans" ADD CONSTRAINT "backup_plans_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_planId_fkey" FOREIGN KEY ("planId") REFERENCES "backup_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_copies" ADD CONSTRAINT "backup_copies_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

