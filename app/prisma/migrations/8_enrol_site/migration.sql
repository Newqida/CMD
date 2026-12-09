-- An invitation belongs to a site: a server enrolled with it lands in that site, not in the default one.
-- Invitations that already exist keep NULL, which means "the site CMD was installed for".
ALTER TABLE "enrol_tokens" ADD COLUMN "siteId" INTEGER;
ALTER TABLE "enrol_tokens" ADD CONSTRAINT "enrol_tokens_siteId_fkey"
  FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;
