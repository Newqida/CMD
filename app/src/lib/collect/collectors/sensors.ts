// IPMI sensors (temperatures, fans, power draw) from Prometheus ipmi_exporter, per server of the site.
// Read by the ipmi module (30 s).
import { query } from '../prom';
import { oneVoice, voiceOf, type Voice } from '@/lib/ironVoice';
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
    query(`${valueMetric}{${sel}}`).then(oneVoice),
    query(`${stateMetric}{${sel}}`).then(oneVoice),
  ]);
  const st = new Map(states.map((r) => [r.metric.id, r.value[1]]));
  return vals
    .map((r) => ({ name: r.metric.name ?? '?', id: r.metric.id ?? '', v: Number(r.value[1]), status: sensorStatus(st.get(r.metric.id)), voice: voiceOf(r) }))
    .filter((r) => Number.isFinite(r.v))
    .sort((x, y) => Number(x.id) - Number(y.id));
}

export interface ThermalSnapshot {
  temperatures: TemperatureReading[];
  fans: FanReading[];
  /** who told it: the management controller over the network, or the system of the server */
  from?: Voice | null;
  error: string | null;
}

/** One machine's BMC readings by its label matcher. */
export async function thermalOf(sel: string): Promise<ThermalSnapshot> {
  const [temps, fans] = await Promise.all([
    ipmiSensors(sel, 'ipmi_temperature_celsius', 'ipmi_temperature_state'),
    ipmiSensors(sel, 'ipmi_fan_speed_rpm', 'ipmi_fan_speed_state'),
  ]);
  return {
    temperatures: temps.map((t) => ({ name: t.name, celsius: t.v, status: t.status })),
    fans: fans.map((f) => ({ name: f.name, rpm: f.v, status: f.status })),
    from: (temps[0] ?? fans[0])?.voice ?? null,
    error: temps.length === 0 && fans.length === 0 ? `ipmi_exporter: no data in Prometheus (${sel})` : null,
  };
}

// Every server of the site separately (lib/servers.ts) — the Dashboard switches between them.
export interface PerServer<T> { servers: Record<string, T> }

export async function collectThermal(): Promise<PerServer<ThermalSnapshot>> {
  const servers: Record<string, ThermalSnapshot> = {};
  await Promise.all(serverTargets().map(async (srv) => {
    if (!srv.ipmi) { servers[srv.device] = { temperatures: [], fans: [], error: 'no ipmi_exporter rows of its own (set rack[].metrics.ipmiInstance)' }; return; }
    try {
      servers[srv.device] = await thermalOf(srv.ipmi);
    } catch (e) {
      servers[srv.device] = { temperatures: [], fans: [], error: e instanceof Error ? e.message : String(e) };
    }
  }));
  return { servers };
}

// What the whole machine draws has another name on every generation: "System Level" (11G), "Pwr Consumption" (12G+),
// "Power Meter" (HPE). A board that names none of them still answers DCMI, which measures the same thing.
const TOTAL_POWER = /system level|pwr consumption|power meter|total/i;
// a PSU's own readings; on a Dell they are plain "Current 1" / "Voltage 1", on others the name says PS or PSU
const OF_PSU = /ps\s*\d|psu|power supply|^(current|voltage)( \d)?$/i;

export async function readPower(sel: string): Promise<PowerReading> {
  const [w, amps, volts] = await Promise.all([
    query(`ipmi_power_watts{${sel}}`).then(oneVoice),
    ipmiSensors(sel, 'ipmi_current_amperes', 'ipmi_current_state'),
    ipmiSensors(sel, 'ipmi_voltage_volts', 'ipmi_voltage_state'),
  ]);
  const total = w.find((r) => TOTAL_POWER.test(r.metric.name ?? '')) ?? (w.length === 1 ? w[0] : undefined)
    ?? (await query(`ipmi_dcmi_power_consumption_watts{${sel}}`))[0];
  const watts = Number(total?.value[1]);
  if (!Number.isFinite(watts)) throw new Error('ipmi_exporter: no reading of the whole machine\'s power');
  // Server BMC: current sensors and voltage sensors in order PSU 1 / PSU 2.
  // boards also report their own rails (CPU VCORE, 3.3V) as voltages; where the PSUs have names, only those count
  const own = <T extends { name: string }>(rows: T[]) => { const x = rows.filter((r) => OF_PSU.test(r.name)); return x.length ? x : rows; };
  const v = own(volts);
  const psu = own(amps).map((a, i) => ({ name: `PSU${i + 1}`, amps: a.v, volts: v[i]?.v ?? 0 }));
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
