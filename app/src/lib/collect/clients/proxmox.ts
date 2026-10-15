// Порт из aggregator (clients/proxmox.ts) — aggregator выведен, агрегатор живёт внутри cc-app (2026-10-05).
import axios, { type AxiosInstance } from 'axios';
import https from 'node:https';

const PROXMOX_HOST = process.env.PROXMOX_HOST ?? '';
const PROXMOX_PORT = Number(process.env.PROXMOX_PORT ?? 8006);
const PROXMOX_NODE = process.env.PROXMOX_NODE ?? '';
const TOKEN_ID = process.env.PROXMOX_TOKEN_ID ?? '';
const TOKEN_SECRET = process.env.PROXMOX_TOKEN_SECRET ?? '';

const http: AxiosInstance = axios.create({
  baseURL: `https://${PROXMOX_HOST}:${PROXMOX_PORT}/api2/json`,
  timeout: 8000,
  httpsAgent: new https.Agent({ rejectUnauthorized: false }),
  headers: TOKEN_ID && TOKEN_SECRET ? { Authorization: `PVEAPIToken=${TOKEN_ID}=${TOKEN_SECRET}` } : {},
});

export function hasCredentials(): boolean {
  return Boolean(TOKEN_ID && TOKEN_SECRET);
}

export interface ProxmoxGuest {
  vmid: number;
  name: string;
  type: 'qemu' | 'lxc';
  status: 'running' | 'stopped';
  cpu?: number;
  cpus?: number;
  mem?: number;
  maxmem?: number;
  disk?: number;
  maxdisk?: number;
  uptime?: number;
  tags?: string;
  // Cumulative I/O counters — потребитель считает rate по разнице ticks.
  netin?: number;
  netout?: number;
  diskread?: number;
  diskwrite?: number;
}

export async function listGuests(): Promise<ProxmoxGuest[]> {
  if (!hasCredentials()) throw new Error('proxmox: no token configured');
  const [lxcRes, qemuRes] = await Promise.all([
    http.get(`/nodes/${PROXMOX_NODE}/lxc`),
    http.get(`/nodes/${PROXMOX_NODE}/qemu`),
  ]);
  const lxc = (lxcRes.data.data ?? []).map((g: Record<string, unknown>) => ({
    ...g,
    type: 'lxc' as const,
  }));
  const qemu = (qemuRes.data.data ?? []).map((g: Record<string, unknown>) => ({
    ...g,
    type: 'qemu' as const,
  }));
  return [...lxc, ...qemu] as ProxmoxGuest[];
}

export interface HostStatus {
  cpu: { model: string; sockets: number; coresPerSocket: number; threads: number; mhz: number };
  memory: { used: number; total: number; free: number };
  swap: { used: number; total: number; free: number };
  rootfs: { used: number; total: number; avail: number };
  kernel: string;
  pveVersion: string;
  bootMode: string;
  uptime: number;
  loadavg: [number, number, number];
}

export interface ProxmoxStorage {
  storage: string;         // Идентификатор (local, Data, Storage, Backups, ISO)
  type: string;            // dir, zfspool, etc.
  content: string;         // comma-separated (images, rootdir, backup, iso, ...)
  active: number;          // 1 = mounted, 0 = offline
  enabled: number;
  total: number;           // bytes
  used: number;
  avail: number;
  used_fraction: number;
}

export async function listStorages(): Promise<ProxmoxStorage[]> {
  if (!hasCredentials()) return [];
  const res = await http.get(`/nodes/${PROXMOX_NODE}/storage`);
  const rows = (res.data?.data ?? []) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    storage:       String(r.storage ?? ''),
    type:          String(r.type ?? ''),
    content:       String(r.content ?? ''),
    active:        Number(r.active ?? 0),
    enabled:       Number(r.enabled ?? 0),
    total:         Number(r.total ?? 0),
    used:          Number(r.used ?? 0),
    avail:         Number(r.avail ?? 0),
    used_fraction: Number(r.used_fraction ?? 0),
  }));
}

export async function getNodeStatus(): Promise<HostStatus | null> {
  if (!hasCredentials()) return null;
  const res = await http.get(`/nodes/${PROXMOX_NODE}/status`);
  const d = res.data?.data;
  if (!d) return null;
  return {
    cpu: {
      model: String(d.cpuinfo?.model ?? 'Unknown').replace(/\s+/g, ' ').trim(),
      sockets: d.cpuinfo?.sockets ?? 0,
      coresPerSocket: d.cpuinfo?.cores ?? 0,
      threads: d.cpuinfo?.cpus ?? 0,
      mhz: Math.round(parseFloat(d.cpuinfo?.mhz ?? '0')),
    },
    memory: { used: d.memory?.used ?? 0, total: d.memory?.total ?? 0, free: d.memory?.free ?? 0 },
    swap: { used: d.swap?.used ?? 0, total: d.swap?.total ?? 0, free: d.swap?.free ?? 0 },
    rootfs: { used: d.rootfs?.used ?? 0, total: d.rootfs?.total ?? 0, avail: d.rootfs?.avail ?? 0 },
    kernel: d['current-kernel']?.release ?? d.kversion ?? 'Unknown',
    pveVersion: String(d.pveversion ?? '').replace(/^pve-manager\//, '').split('/')[0],
    bootMode: d['boot-info']?.mode ?? 'unknown',
    uptime: d.uptime ?? 0,
    loadavg: [
      parseFloat(d.loadavg?.[0] ?? '0'),
      parseFloat(d.loadavg?.[1] ?? '0'),
      parseFloat(d.loadavg?.[2] ?? '0'),
    ],
  };
}

// Конфиг гостя (cores, memory, rootfs, net0, onboot, tags, ostype…) — для страницы /infrastructure/{vmid}.
export async function getGuestConfig(type: 'lxc' | 'qemu', vmid: number): Promise<Record<string, unknown> | null> {
  if (!hasCredentials()) return null;
  const res = await http.get(`/nodes/${PROXMOX_NODE}/${type}/${vmid}/config`);
  return (res.data?.data ?? null) as Record<string, unknown> | null;
}
