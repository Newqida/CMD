// Порт из aggregator (clients/alertmanager.ts) — aggregator выведен, агрегатор живёт внутри cc-app (2026-10-05).
import axios from 'axios';
import { loadInventory, prometheusAuth } from '@/lib/inventory';

const ALERTMANAGER_URL = process.env.ALERTMANAGER_URL ?? loadInventory().alertmanager.url;
const PROMETHEUS_URL = process.env.PROMETHEUS_URL ?? loadInventory().prometheus.url;

export interface AmAlert {
  fingerprint: string;
  startsAt: string;
  endsAt: string;
  updatedAt: string;
  status: {
    state: 'active' | 'suppressed' | 'unprocessed';
    silencedBy: string[];
    inhibitedBy: string[];
  };
  labels: Record<string, string>;
  annotations: Record<string, string>;
  receivers: Array<{ name: string }>;
}

export interface PromRule {
  name: string;
  query: string;
  duration: number;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  state?: 'inactive' | 'pending' | 'firing';
  health: 'ok' | 'err' | 'unknown';
  type: 'alerting' | 'recording';
  alerts?: Array<{
    labels: Record<string, string>;
    annotations: Record<string, string>;
    state: string;
    activeAt: string;
    value: string;
  }>;
  lastError?: string;
}

export interface PromRuleGroup {
  name: string;
  file: string;
  interval: number;
  rules: PromRule[];
}

export interface AmSilence {
  id: string;
  status: { state: 'active' | 'pending' | 'expired' };
  startsAt: string;
  endsAt: string;
  createdBy: string;
  comment: string;
  matchers: Array<{ name: string; value: string; isRegex: boolean; isEqual: boolean }>;
}

export async function getActiveAlerts(): Promise<AmAlert[]> {
  try {
    const res = await axios.get(`${ALERTMANAGER_URL}/api/v2/alerts`, {
      params: { active: true, silenced: true, inhibited: true, unprocessed: false },
      timeout: 8000,
    });
    return (res.data ?? []) as AmAlert[];
  } catch {
    return [];
  }
}

export async function getRules(): Promise<PromRuleGroup[]> {
  try {
    const res = await axios.get(`${PROMETHEUS_URL}/api/v1/rules`, { timeout: 8000, auth: prometheusAuth() });
    return (res.data?.data?.groups ?? []) as PromRuleGroup[];
  } catch {
    return [];
  }
}

export async function getSilences(): Promise<AmSilence[]> {
  try {
    const res = await axios.get(`${ALERTMANAGER_URL}/api/v2/silences`, { timeout: 8000 });
    return (res.data ?? []) as AmSilence[];
  } catch {
    return [];
  }
}
