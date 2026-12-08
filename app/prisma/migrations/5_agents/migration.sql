-- Agents: servers that report to the hub by themselves, and the one-time tokens they enrol with.
-- Only the sha256 of every token is stored; the plaintext is shown once when it is created.
-- CreateTable
CREATE TABLE "agents" (
    "id" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "version" TEXT,
    "os" TEXT,
    "site" TEXT,
    "deviceId" INTEGER,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),
    "lastIp" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrol_tokens" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "site" TEXT,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "enrol_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agents_hostname_key" ON "agents"("hostname");
CREATE UNIQUE INDEX "agents_tokenHash_key" ON "agents"("tokenHash");
CREATE INDEX "agents_lastSeenAt_idx" ON "agents"("lastSeenAt");
CREATE UNIQUE INDEX "enrol_tokens_tokenHash_key" ON "enrol_tokens"("tokenHash");
