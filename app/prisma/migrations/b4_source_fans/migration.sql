-- Fan speed through a server's management controller (lib/fanControl.ts, agent/fans.go). Off for every server until an
-- admin turns it on; fansPercent 0 is "automatic".
ALTER TABLE "sources" ADD COLUMN "fansOn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "sources" ADD COLUMN "fansPercent" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sources" ADD COLUMN "fansSetAt" TIMESTAMP(3);
ALTER TABLE "sources" ADD COLUMN "fansBy" TEXT;
