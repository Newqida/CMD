-- One agent's place in the private link. The public half only: the private key is handed to the agent
-- at enrolment and never stored, so this table cannot give anyone access to the tunnel.
CREATE TABLE "vpn_peers" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vpn_peers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vpn_peers_agentId_key" ON "vpn_peers"("agentId");
CREATE UNIQUE INDEX "vpn_peers_publicKey_key" ON "vpn_peers"("publicKey");
CREATE UNIQUE INDEX "vpn_peers_address_key" ON "vpn_peers"("address");

-- Revoking an agent takes its peer with it: one act in the interface, not two.
ALTER TABLE "vpn_peers" ADD CONSTRAINT "vpn_peers_agentId_fkey"
    FOREIGN KEY ("agentId") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
