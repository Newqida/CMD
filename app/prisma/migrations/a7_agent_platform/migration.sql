-- The Proxmox of a server that reports through an agent: node, token (sealed), and the node's own CA.
-- Removing the agent removes this with it.
CREATE TABLE "agent_platforms" (
    "agentId" TEXT NOT NULL,
    "node" TEXT NOT NULL,
    "tokenId" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "ca" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_platforms_pkey" PRIMARY KEY ("agentId")
);

ALTER TABLE "agent_platforms" ADD CONSTRAINT "agent_platforms_agentId_fkey"
    FOREIGN KEY ("agentId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
