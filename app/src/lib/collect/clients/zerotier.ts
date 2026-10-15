// ZeroTier client for the collectors.
import axios from 'axios';

// ZeroTier Central API — https://docs.zerotier.com/api/central/ref/
// Base:  https://api.zerotier.com/api/v1
// Auth:  Authorization: token <API_TOKEN>
//
// The token is created in my.zerotier.com → Account → API Access Tokens.
// Scope — read only (network + member listing). Never creates members.

const ZT_BASE = 'https://api.zerotier.com/api/v1';
const ZT_TOKEN = process.env.ZEROTIER_API_TOKEN ?? '';
const ZT_NETWORK = process.env.ZEROTIER_NETWORK_ID ?? '';

export function hasCredentials(): boolean {
  return Boolean(ZT_TOKEN && ZT_NETWORK);
}

export interface NetworkInfo {
  id: string;
  name: string;
  description: string;
  routes: Array<{ target: string; via: string | null }>;
  subnet: string | null;
  online: boolean;
  authorizedMemberCount: number;
  totalMemberCount: number;
  createdAt: string | null;
}

export interface Member {
  nodeId: string;              // ZeroTier address (10 hex chars)
  name: string;                // human-friendly (config.name or the description)
  description: string;
  ztAddresses: string[];       // the member's addresses inside the ZeroTier network
  physicalAddress: string | null; // public IP endpoint the client connects from
  online: boolean;
  lastOnline: number | null;   // Unix ms
  lastSeen: number | null;
  authorized: boolean;
  bridged: boolean;
  clientVersion: string | null;
  physicalLocation: { country?: string; region?: string } | null;
}

async function ztGet<T>(path: string): Promise<T> {
  if (!hasCredentials()) throw new Error('zerotier: no credentials');
  const res = await axios.get(`${ZT_BASE}${path}`, {
    timeout: 10_000,
    headers: {
      Authorization: `token ${ZT_TOKEN}`,
      Accept: 'application/json',
    },
  });
  return res.data as T;
}

export async function getNetwork(): Promise<NetworkInfo> {
  interface Raw {
    id: string;
    config?: {
      name?: string;
      routes?: Array<{ target: string; via: string | null }>;
      creationTime?: number;
    };
    description?: string;
    onlineMemberCount?: number;
    authorizedMemberCount?: number;
    totalMemberCount?: number;
  }
  const raw = await ztGet<Raw>(`/network/${ZT_NETWORK}`);
  const routes = raw.config?.routes ?? [];
  // The first route.target without via is the network subnet itself.
  const subnet = routes.find((r) => !r.via)?.target ?? null;
  return {
    id: raw.id,
    name: raw.config?.name ?? '',
    description: raw.description ?? '',
    routes,
    subnet,
    online: (raw.onlineMemberCount ?? 0) > 0,
    authorizedMemberCount: raw.authorizedMemberCount ?? 0,
    totalMemberCount: raw.totalMemberCount ?? 0,
    createdAt: raw.config?.creationTime ? new Date(raw.config.creationTime).toISOString() : null,
  };
}

export async function getMembers(): Promise<Member[]> {
  interface Raw {
    nodeId: string;
    name?: string;
    description?: string;
    online?: boolean;
    lastOnline?: number;
    lastSeen?: number;
    physicalAddress?: string;
    clientVersion?: string;
    physicalLocation?: { country?: string; region?: string };
    config?: {
      ipAssignments?: string[];
      authorized?: boolean;
      activeBridge?: boolean;
    };
  }
  const raw = await ztGet<Raw[]>(`/network/${ZT_NETWORK}/member`);
  return raw.map((m) => ({
    nodeId: m.nodeId,
    name: m.name ?? m.description ?? m.nodeId,
    description: m.description ?? '',
    ztAddresses: m.config?.ipAssignments ?? [],
    physicalAddress: m.physicalAddress ?? null,
    online: Boolean(m.online),
    lastOnline: m.lastOnline ?? null,
    lastSeen: m.lastSeen ?? null,
    authorized: Boolean(m.config?.authorized),
    bridged: Boolean(m.config?.activeBridge),
    clientVersion: m.clientVersion ?? null,
    physicalLocation: m.physicalLocation ?? null,
  }));
}
