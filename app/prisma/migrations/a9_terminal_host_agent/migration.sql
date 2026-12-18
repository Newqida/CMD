-- A terminal machine its own agent registered (agent/setup-terminal.sh → POST /api/agent/terminal): one per agent,
-- and it goes when the agent row goes. Machines added by hand keep agentId empty.
ALTER TABLE "terminal_hosts" ADD COLUMN "agentId" TEXT;

CREATE UNIQUE INDEX "terminal_hosts_agentId_key" ON "terminal_hosts"("agentId");

ALTER TABLE "terminal_hosts" ADD CONSTRAINT "terminal_hosts_agentId_fkey"
    FOREIGN KEY ("agentId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
