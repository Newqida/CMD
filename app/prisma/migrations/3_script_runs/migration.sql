-- Script run journal: who ran which script or playbook, exit code.
-- CreateTable
CREATE TABLE "script_runs" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "exitCode" INTEGER,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "script_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "script_runs_startedAt_idx" ON "script_runs"("startedAt");
