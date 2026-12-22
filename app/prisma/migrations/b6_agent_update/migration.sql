-- An update of an agent asked for in Settings → Agents (lib/agentUpdate.ts): the hub says so in its answer to the agent.
ALTER TABLE "agents" ADD COLUMN "updateTo" TEXT;
ALTER TABLE "agents" ADD COLUMN "updateAskedAt" TIMESTAMP(3);
ALTER TABLE "agents" ADD COLUMN "updateBy" TEXT;
