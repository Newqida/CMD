-- A server gets a name of its own: the hostname stays as the identity, the name is what people read.
-- AlterTable
ALTER TABLE "agents" ADD COLUMN "name" TEXT;
