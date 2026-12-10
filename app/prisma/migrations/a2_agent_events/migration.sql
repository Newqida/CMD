-- Events from an agent: the moment something changed, not the state after it.
--
-- A snapshot answers "what is this server now", and that is not the same question as "when did the disk
-- disappear". An hourly snapshot can say a disk is gone; only an event can say it went at 03:40, while the
-- one before it went at 03:12 — which is the difference between a dead disk and a dying backplane.
--
-- The agent is what notices: it compares the snapshot it is about to send with the last one it sent, and
-- what differs becomes an event with its own moment. Events have their own queue on the agent, so a hub
-- that was down loses none of them.
--
-- Deliberately not alerts: nothing here fires, pages anybody or needs acknowledging. It is a history of
-- what the iron did, kept per server and trimmed to the last few hundred.
CREATE TABLE "agent_events" (
  "id"         BIGSERIAL    NOT NULL,
  "agentId"    TEXT         NOT NULL,
  -- when it happened on the server; the agent's own clock, which is why receivedAt is kept as well
  "at"         TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- what kind of thing happened: disk-gone, disk-new, disk-health, link-down, link-up, nic-gone, nic-new,
  -- chassis-changed. A kind CMD does not know is still stored and still shown by its own name: a newer
  -- agent must not be silenced by an older hub.
  "kind"       TEXT         NOT NULL,
  -- info / warn / bad, as the agent judged it; the hub only decides the colour
  "severity"   TEXT         NOT NULL DEFAULT 'info',
  -- which disk, which interface: a name a person recognises
  "subject"    TEXT         NOT NULL,
  -- the particulars, free-form on purpose: serial, model, the old and the new value
  "detail"     JSONB,
  CONSTRAINT "agent_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_events_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- the server's own history, newest first — the only way this table is ever read
CREATE INDEX "agent_events_agentId_at_idx" ON "agent_events"("agentId", "at" DESC);
