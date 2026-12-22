import { hostInstance } from '@/lib/inventory'
// Fast collectors (5 s): CPU and bandwidth.
import { query } from '../prom';
import { rate } from '../rate';

export interface VmSnapshot {
  instance: string;
  cpuRatio: number;
}

export interface BandwidthEntry {
  instance: string;
  rxBps: number;
  txBps: number;
  totalBps: number;
}

export interface BandwidthSnapshot {
  perInstance: BandwidthEntry[];
  aggregate: { rxBps: number; txBps: number; totalBps: number };
}

/** load of every thread of the server CPU, % (like btop) */
export interface CpuCore { cpu: number; pct: number }

/** sel — which machine: this installation's host by default, `cmd_host="…"` for one behind an agent */
export async function collectCpuCores(sel = `instance="${hostInstance()}"`, win = '30s'): Promise<CpuCore[]> {
  const rows = await query(
    `100 - ${rate(`node_cpu_seconds_total{mode="idle",${sel}}`, win)} * 100`,
  );
  return rows
    .map((r) => ({ cpu: Number(r.metric.cpu), pct: Math.max(0, Math.min(100, Number(r.value[1]))) }))
    .filter((r) => !Number.isNaN(r.cpu) && !Number.isNaN(r.pct))
    .sort((a, b) => a.cpu - b.cpu);
}

export async function collectVms(): Promise<VmSnapshot[]> {
  const rows = await query(
    'avg by (instance) (rate(node_cpu_seconds_total{mode!="idle"}[1m]))',
  );
  return rows
    .map((r) => ({
      instance: r.metric.instance ?? '?',
      cpuRatio: Number(r.value[1]),
    }))
    .filter((r) => !Number.isNaN(r.cpuRatio));
}

export async function collectBandwidth(): Promise<BandwidthSnapshot> {
  const [rxRows, txRows] = await Promise.all([
    query(
      'sum by (instance) (rate(node_network_receive_bytes_total{device!="lo"}[1m]))',
    ),
    query(
      'sum by (instance) (rate(node_network_transmit_bytes_total{device!="lo"}[1m]))',
    ),
  ]);

  const byInstance = new Map<string, { rxBps: number; txBps: number }>();
  for (const r of rxRows) {
    const inst = r.metric.instance ?? '?';
    const cur = byInstance.get(inst) ?? { rxBps: 0, txBps: 0 };
    cur.rxBps = Number(r.value[1]) || 0;
    byInstance.set(inst, cur);
  }
  for (const r of txRows) {
    const inst = r.metric.instance ?? '?';
    const cur = byInstance.get(inst) ?? { rxBps: 0, txBps: 0 };
    cur.txBps = Number(r.value[1]) || 0;
    byInstance.set(inst, cur);
  }

  const perInstance: BandwidthEntry[] = Array.from(byInstance.entries()).map(([instance, v]) => ({
    instance,
    rxBps: v.rxBps,
    txBps: v.txBps,
    totalBps: v.rxBps + v.txBps,
  }));
  const aggregate = perInstance.reduce(
    (acc, e) => ({
      rxBps: acc.rxBps + e.rxBps,
      txBps: acc.txBps + e.txBps,
      totalBps: acc.totalBps + e.totalBps,
    }),
    { rxBps: 0, txBps: 0, totalBps: 0 },
  );
  return { perInstance, aggregate };
}
