// IPMI sensors (temperatures, fans, power draw) from Prometheus ipmi_exporter, per server of the site.
// Read by the ipmi module (30 s).
import { query } from '../prom';
import { serverTargets } from '@/lib/servers';
import { loadInventory } from '@/lib/inventory';

// ── IPMI: Prometheus ipmi_exporter on the host (local BMC /dev/ipmi0, job="ipmi").
// In-band access works even when the BMC network port is unplugged.
// The shape is what TemperatureCard / FansCard / PowerCard expect.
// Fan control (/api/hardware/fan-speed) is still direct IPMI — that is a write.
export interface TemperatureReading { name: string; celsius: number; status: string }
export interface FanReading { name: string; rpm: number; status: string }
export interface PowerReading {
  watts: number;
  psu: { name: string; amps: number; volts: number }[];
  status: string;
}

// ipmi_*_state: 0 nominal, 1 warning, 2 critical → a string status as in ipmitool sdr.
function sensorStatus(state: string | undefined): string {
  return state === undefined || state === '0' ? 'ok' : state === '1' ? 'nc' : 'cr';
}

async function ipmiSensors(sel: string, valueMetric: string, stateMetric: string) {
  const [vals, states] = await Promise.all([
    query(`${valueMetric}{${sel}}`),
    query(`${stateMetric}{${sel}}`),
  ]);
  const st = new Map(states.map((r) => [r.metric.id, r.value[1]]));
  return vals
    .map((r) => ({ name: r.metric.name ?? '?', id: r.metric.id ?? '', v: Number(r.value[1]), status: sensorStatus(st.get(r.metric.id)) }))
    .filter((r) => Number.isFinite(r.v))
    .sort((x, y) => Number(x.id) - Number(y.id));
}

export interface ThermalSnapshot {
  temperatures: TemperatureReading[];
  fans: FanReading[];
  error: string | null;
}

// Every server of the site separately (lib/servers.ts) — the Dashboard switches between them.
export interface PerServer<T> { servers: Record<string, T> }

export async function collectThermal(): Promise<PerServer<ThermalSnapshot>> {
  const servers: Record<string, ThermalSnapshot> = {};
  await Promise.all(serverTargets().map(async (srv) => {
    if (!srv.ipmi) { servers[srv.device] = { temperatures: [], fans: [], error: 'no ipmi_exporter rows of its own (set rack[].metrics.ipmiInstance)' }; return; }
    try {
      const [temps, fans] = await Promise.all([
        ipmiSensors(srv.ipmi, 'ipmi_temperature_celsius', 'ipmi_temperature_state'),
        ipmiSensors(srv.ipmi, 'ipmi_fan_speed_rpm', 'ipmi_fan_speed_state'),
      ]);
      servers[srv.device] = {
        temperatures: temps.map((t) => ({ name: t.name, celsius: t.v, status: t.status })),
        fans: fans.map((f) => ({ name: f.name, rpm: f.v, status: f.status })),
        error: temps.length === 0 && fans.length === 0 ? `ipmi_exporter: no data in Prometheus (${srv.ipmi})` : null,
      };
    } catch (e) {
      servers[srv.device] = { temperatures: [], fans: [], error: e instanceof Error ? e.message : String(e) };
    }
  }));
  return { servers };
}

async function readPower(sel: string): Promise<PowerReading> {
  const [w, amps, volts] = await Promise.all([
    query(`ipmi_power_watts{${sel},name="System Level"}`),
    ipmiSensors(sel, 'ipmi_current_amperes', 'ipmi_current_state'),
    ipmiSensors(sel, 'ipmi_voltage_volts', 'ipmi_voltage_state'),
  ]);
  const watts = Number(w[0]?.value[1]);
  if (!Number.isFinite(watts)) throw new Error('ipmi_exporter: no ipmi_power_watts (System Level)');
  // Server BMC: current sensors and voltage sensors in order PSU 1 / PSU 2.
  const psu = amps.map((a, i) => ({ name: `PSU${i + 1}`, amps: a.v, volts: volts[i]?.v ?? 0 }));
  return { watts, psu, status: 'ok' };
}

// Draw in watts + what is needed to estimate the cost on the page: the electricity price from the site description
// (site.json → electricity; empty — only kWh are shown) and the PSU rating from the server template (colour thresholds).
export interface PowerSnapshot extends PowerReading {
  price: number | null;
  currency: string;
  psuWatts: number;
  psuCount: number;
  error: string | null;
}

export async function collectPower(): Promise<PerServer<PowerSnapshot>> {
  const el = loadInventory().electricity;
  const price = el?.price && el.price > 0 ? el.price : null;
  const currency = el?.currency ?? '';
  const servers: Record<string, PowerSnapshot> = {};
  await Promise.all(serverTargets().map(async (srv) => {
    const base = { price, currency, psuWatts: srv.psuWatts, psuCount: srv.psuCount };
    try {
      if (!srv.ipmi) throw new Error('no ipmi_exporter rows of its own (set rack[].metrics.ipmiInstance)');
      servers[srv.device] = { ...(await readPower(srv.ipmi)), ...base, error: null };
    } catch (err) {
      servers[srv.device] = { watts: 0, psu: [], status: 'error', ...base, error: err instanceof Error ? err.message : String(err) };
    }
  }));
  return { servers };
}
