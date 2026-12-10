-- The client certificate an agent presents (platform/protocols.md, «Взаимный TLS»).
--
-- These columns were added to the installation they were written on without a migration, so the schema knew
-- them and a fresh database did not: the agent routes compiled, and the first enrolment on a new install
-- died with "the column mtls does not exist". This migration is that omission, written down.
--
-- Nothing here is unique except the fingerprint: two agents sharing a certificate would mean one of them is
-- answering for the other, which is exactly what the fingerprint check exists to prevent.
ALTER TABLE "agents"
  ADD COLUMN IF NOT EXISTS "certFingerprint" TEXT,
  ADD COLUMN IF NOT EXISTS "certSerial"      TEXT,
  ADD COLUMN IF NOT EXISTS "certIssuedAt"    TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "certNotAfter"    TIMESTAMP(3),
  -- off by default: an agent only expects to present a certificate once it has been given one, and a
  -- column that defaulted to true would lock out every agent that enrolled before this
  ADD COLUMN IF NOT EXISTS "mtls" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS "agents_certFingerprint_key" ON "agents"("certFingerprint");
