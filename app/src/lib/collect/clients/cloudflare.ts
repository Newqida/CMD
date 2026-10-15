// Порт из aggregator (clients/cloudflare.ts) — aggregator выведен, агрегатор живёт внутри cc-app (2026-10-05).
import axios from 'axios';

const CF_TOKEN = process.env.CLOUDFLARE_API_TOKEN ?? '';
const CF_ZONE = process.env.CLOUDFLARE_ZONE_ID ?? '';

export function hasCredentials(): boolean {
  return Boolean(CF_TOKEN && CF_ZONE);
}

export interface AnalyticsTotals {
  requests: number;
  cachedRequests: number;
  bytes: number;
  cachedBytes: number;
  threats: number;
  uniques: number;
}

export interface AnalyticsDaily extends AnalyticsTotals {
  date: string;
}

export interface CountryEntry {
  country: string;
  requests: number;
}

export async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  if (!hasCredentials()) throw new Error('cloudflare: no credentials');
  const res = await axios.post(
    'https://api.cloudflare.com/client/v4/graphql',
    { query, variables },
    {
      timeout: 10_000,
      headers: {
        Authorization: `Bearer ${CF_TOKEN}`,
        'Content-Type': 'application/json',
      },
    },
  );
  if (res.data?.errors?.length) {
    throw new Error(`cloudflare graphql: ${JSON.stringify(res.data.errors).slice(0, 200)}`);
  }
  return res.data.data as T;
}

export async function getAnalytics(days = 7): Promise<{ totals: AnalyticsTotals; daily: AnalyticsDaily[] }> {
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  const q = `
    query ($zoneTag: String!, $from: Date!, $to: Date!) {
      viewer {
        zones(filter: { zoneTag: $zoneTag }) {
          httpRequests1dGroups(limit: 100, filter: { date_geq: $from, date_leq: $to }) {
            dimensions { date }
            sum { requests cachedRequests bytes cachedBytes threats }
            uniq { uniques }
          }
        }
      }
    }
  `;
  type Row = {
    dimensions: { date: string };
    sum: { requests: number; cachedRequests: number; bytes: number; cachedBytes: number; threats: number };
    uniq: { uniques: number };
  };
  type Resp = { viewer: { zones: Array<{ httpRequests1dGroups: Row[] }> } };

  const data = await graphql<Resp>(q, {
    zoneTag: CF_ZONE,
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  });
  const rows = data.viewer.zones[0]?.httpRequests1dGroups ?? [];
  const daily: AnalyticsDaily[] = rows.map((r) => ({
    date: r.dimensions.date,
    requests: r.sum.requests,
    cachedRequests: r.sum.cachedRequests,
    bytes: r.sum.bytes,
    cachedBytes: r.sum.cachedBytes,
    threats: r.sum.threats,
    uniques: r.uniq.uniques,
  }));
  const totals: AnalyticsTotals = daily.reduce(
    (acc, d) => ({
      requests: acc.requests + d.requests,
      cachedRequests: acc.cachedRequests + d.cachedRequests,
      bytes: acc.bytes + d.bytes,
      cachedBytes: acc.cachedBytes + d.cachedBytes,
      threats: acc.threats + d.threats,
      uniques: acc.uniques + d.uniques,
    }),
    { requests: 0, cachedRequests: 0, bytes: 0, cachedBytes: 0, threats: 0, uniques: 0 },
  );
  return { totals, daily };
}

export async function getCountries(hoursBack = 23): Promise<CountryEntry[]> {
  const to = new Date();
  const from = new Date(to.getTime() - hoursBack * 60 * 60 * 1000);
  const q = `
    query ($zoneTag: String!, $from: Time!) {
      viewer {
        zones(filter: { zoneTag: $zoneTag }) {
          httpRequestsAdaptiveGroups(
            limit: 200
            filter: { datetime_gt: $from }
          ) {
            count
            dimensions { clientCountryName }
          }
        }
      }
    }
  `;
  type Row = { count: number; dimensions: { clientCountryName: string } };
  type Resp = { viewer: { zones: Array<{ httpRequestsAdaptiveGroups: Row[] }> } };
  const data = await graphql<Resp>(q, {
    zoneTag: CF_ZONE,
    from: from.toISOString(),
  });
  const rows = data.viewer.zones[0]?.httpRequestsAdaptiveGroups ?? [];
  const byCountry = new Map<string, number>();
  for (const r of rows) {
    const c = r.dimensions.clientCountryName;
    if (!c || c === 'XX') continue;
    byCountry.set(c, (byCountry.get(c) ?? 0) + r.count);
  }
  return Array.from(byCountry.entries())
    .map(([country, requests]) => ({ country, requests }))
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 20);
}
