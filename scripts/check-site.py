#!/usr/bin/env python3
"""CMD site check: configs are readable, templates exist, data sources answer.

    scripts/check-site.py            # from the project root; reads .env, site.json, inventory.json
    scripts/check-site.py --brief    # only what is wrong (install.sh uses this)
Exit code 0 — no errors (warnings are allowed), 1 — there are errors. Secrets are never printed.
"""
import json, os, ssl, subprocess, sys, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CTX = ssl.create_default_context(); CTX.check_hostname = False; CTX.verify_mode = ssl.CERT_NONE
errors = warnings = 0
BRIEF = '--brief' in sys.argv

def head(m):
    if not BRIEF: print(m)
def ok(m):
    if not BRIEF: print(f"  ok    {m}")
def warn(m):
    global warnings; warnings += 1
    if not BRIEF: print(f"  WARN  {m}")
def err(m):
    global errors; errors += 1; print(f"  ERROR {m}")

def load_env(path):
    env = {}
    if os.path.exists(path):
        for ln in open(path):
            ln = ln.strip()
            if ln and not ln.startswith('#') and '=' in ln:
                k, v = ln.split('=', 1); env[k] = v.strip().strip('"')
    return env

def get(url, headers=None, timeout=6):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return json.loads(r.read().decode())

head("1. Files")
env = load_env(os.path.join(ROOT, '.env'))
if not env: err(".env not found or empty — run ./install.sh")
# Required everywhere. A platform to read is NOT required: CMD runs on agents alone, and Proxmox
# is one source among them (CMD_SOURCE in .env) — its keys are checked only once some are filled in.
PROXMOX_KEYS = ('PROXMOX_HOST', 'PROXMOX_TOKEN_ID', 'PROXMOX_TOKEN_SECRET', 'PROXMOX_NODE')
required = ['POSTGRES_PASSWORD', 'NEXTAUTH_SECRET', 'ADMIN_USERNAME']
if any(env.get(k) for k in PROXMOX_KEYS):
    required += list(PROXMOX_KEYS)      # half-filled Proxmox settings are a mistake, not a choice
for k in required:
    v = env.get(k, '')
    if not v: err(f".env: {k} is not set")
    elif any(x in v.lower() for x in ('changeme', 'your-', 'generate_with')): err(f".env: {k} — still the placeholder from the example")
if env.get('ADMIN_PASSWORD'): warn("ADMIN_PASSWORD is still in .env — delete the line after the first sign-in")
if env and not errors: ok(".env: required values are set")
mode = oct(os.stat(os.path.join(ROOT, '.env')).st_mode & 0o777) if os.path.exists(os.path.join(ROOT, '.env')) else ''
if mode and mode != '0o600': warn(f".env is readable by other users ({mode}) — chmod 600 .env")

site = {}
try:
    site = json.load(open(os.path.join(ROOT, 'site.json'))); ok("site.json is readable")
except FileNotFoundError: err("site.json not found — copy site.example.json")
except json.JSONDecodeError as e: err(f"site.json: JSON error — {e}")
try:
    inv = json.load(open(os.path.join(ROOT, 'inventory.json'))); ok(f"inventory.json is readable ({len(inv.get('nodes', []))} containers and VMs)")
except FileNotFoundError: inv = {}; warn("inventory.json not found — run scripts/audit.sh")
except json.JSONDecodeError as e: inv = {}; err(f"inventory.json: JSON error — {e}")
cfg = {**inv, **site}

head("2. Device templates")
tdir = os.path.join(ROOT, 'app', 'src', 'devices', 'templates')
templates = {}
for f in sorted(os.listdir(tdir)):
    if f.endswith('.json'):
        t = json.load(open(os.path.join(tdir, f))); templates[t['id']] = t['kind']
kinds = {}
for r in site.get('rack', []):
    t = r.get('template')
    if t not in templates: err(f"rack: template \"{t}\" is not in app/src/devices/templates"); continue
    kinds[templates[t]] = kinds.get(templates[t], 0) + 1
    ok(f"rack: {r.get('title') or r.get('device')} → {t} ({templates[t]})")
devs = [r.get('device') for r in site.get('rack', [])]
for d in sorted({d for d in devs if devs.count(d) > 1}): err(f"rack: device \"{d}\" is repeated — every device needs its own")
srv_ids = {r.get('device') for r in site.get('rack', []) if templates.get(r.get('template')) == 'server'}
for r in site.get('rack', []):
    if r.get('attachedTo') and r['attachedTo'] not in srv_ids: err(f"rack {r.get('device')}: attachedTo=\"{r['attachedTo']}\" — there is no such server in rack")
_jobs = {}
for r in site.get('rack', []):
    if templates.get(r.get('template')) == 'server':
        me = r.get('metrics') or {}
        if not me.get('ipmiInstance'): _jobs.setdefault(me.get('ipmiJob', 'ipmi'), []).append(r.get('device'))
for job, ds in _jobs.items():
    if len(ds) > 1: warn(f"rack: servers {', '.join(ds)} share the job \"{job}\" without metrics.ipmiInstance — only {ds[0]} gets the BMC readings")
if kinds.get('switch', 0) > 1:
    for r in site.get('rack', []):
        if templates.get(r.get('template')) == 'switch' and not (r.get('metrics') or {}).get('switch'): err(f"rack {r.get('device')}: there are several switches — set metrics.switch (this switch's SNMP_NAME)")
if not site.get('rack'): warn("rack is empty — the hardware diagram will be empty")

head("3. Proxmox")
if env.get('PROXMOX_HOST') and env.get('PROXMOX_TOKEN_SECRET'):
    try:
        base = f"https://{env['PROXMOX_HOST']}:{env.get('PROXMOX_PORT', '8006')}/api2/json"
        r = get(f"{base}/nodes", {'Authorization': f"PVEAPIToken={env['PROXMOX_TOKEN_ID']}={env['PROXMOX_TOKEN_SECRET']}"})
        names = [n['node'] for n in r.get('data', [])]
        (ok if env.get('PROXMOX_NODE') in names else err)(f"API answers, nodes: {', '.join(names)}; PROXMOX_NODE={env.get('PROXMOX_NODE')}")
    except Exception as e: err(f"API unavailable or the token does not fit: {str(e)[:120]}")
elif env.get('CMD_SOURCE', 'none') == 'none': ok("not configured on purpose (CMD_SOURCE=none) — servers report through the agent")
else: warn("skipped — no PROXMOX_HOST / token")

head("4. Prometheus and modules")
prom = (cfg.get('prometheus') or {}).get('url', '')
# Prometheus login, if it requires a password (PROMETHEUS_USER / PROMETHEUS_PASSWORD in .env)
def prom_auth():
    u, p = env.get('PROMETHEUS_USER', ''), env.get('PROMETHEUS_PASSWORD', '')
    if not (u and p): return {}
    import base64
    return {'Authorization': 'Basic ' + base64.b64encode(f"{u}:{p}".encode()).decode()}
# CMD's own store (cc-victoria, where the agents push) has no address on the host: the name "victoria"
# only resolves inside the compose network. Such a check goes through a container that is on it.
prom_internal = urllib.parse.urlparse(prom).hostname == 'victoria'
def get_prom(url):
    if not prom_internal: return get(url, headers=prom_auth())
    r = subprocess.run(['docker', 'exec', 'cc-nginx', 'wget', '-qO-', url],
                       capture_output=True, text=True, timeout=20)
    if r.returncode != 0: raise RuntimeError('CMD is not running — its own store answers only from inside')
    return json.loads(r.stdout)
def q(expr):
    r = get_prom(f"{prom}/api/v1/query?" + urllib.parse.urlencode({'query': expr}))
    return r['data']['result']
# module → an expression that must return at least one series (app/src/modules/<id>/module.json, shared with the app)
_MODS = os.path.join(ROOT, 'app/src/modules')
MODULE_METRIC = {m['id']: m['check'] for m in (json.load(open(os.path.join(_MODS, d, 'module.json'))) for d in sorted(os.listdir(_MODS)) if os.path.isfile(os.path.join(_MODS, d, 'module.json'))) if m.get('check')}
mods = site.get('modules', {})
if not prom:
    # Not an error: a site may have no Prometheus at all. Charts stay empty until a source of metrics
    # exists — either Prometheus here, or the agents pushing into CMD's own store (INSTALL.md).
    warn("prometheus.url is not set — charts and the Dashboard stay empty until a source of metrics is added")
else:
    try:
        up = q('up')
        if prom_internal: ok(f"CMD's own store answers: {len(up)} servers sending metrics" if up else "CMD's own store answers — no server is sending metrics yet (Settings → Agents)")
        else: ok(f"Prometheus answers: {len(up)} targets, {sum(1 for r in up if r['value'][1] == '0')} down")
        for m, expr in MODULE_METRIC.items():
            on = mods.get(m, True) is not False
            try: have = len(q(expr)) > 0
            except Exception: have = False
            if on and have: ok(f"module {m}: metrics present")
            elif on and not have: err(f"module {m} is enabled but has no metrics ({expr}) — install the collector or disable the module in site.json")
            elif have: warn(f"module {m} is disabled although metrics exist — it can be enabled")
        for r in site.get('rack', []):
            me = r.get('metrics') or {}
            if templates.get(r.get('template')) == 'server' and not me.get('instance'): err(f"rack {r.get('device')}: metrics.instance is not set — the instance label of the server's node_exporter (see up{{job=~\".*node.*\"}} in Prometheus)")
            if me.get('instance') and not q(f'node_uname_info{{instance="{me["instance"]}"}}'): err(f"rack {r.get('device')}: no node_exporter with instance=\"{me['instance']}\"")
            if me.get('enclosure') and mods.get('enclosure', True) and not q(f'cmd_hw_enclosure_bay{{enclosure="{me["enclosure"]}"}}'): err(f"rack {r.get('device')}: no bays with enclosure=\"{me['enclosure']}\"")
            if r.get('pool') and not q(f'node_zfs_zpool_state{{zpool="{r["pool"]}"}}'): warn(f"rack {r.get('device')}: pool \"{r['pool']}\" not found in the metrics")
    except Exception as e:
        if prom_internal: warn(f"CMD's own store could not be checked from the host: {str(e)[:120]} — start CMD and run ./install.sh --check again")
        else: err(f"Prometheus unavailable ({prom}): {str(e)[:120]}")
for name, key in (('Loki', 'loki'), ('Alertmanager', 'alertmanager')):
    url = (cfg.get(key) or {}).get('url', '')
    if not url: ok(f"{name}: not used (no address)"); continue
    try:
        urllib.request.urlopen(url + ('/loki/api/v1/labels' if key == 'loki' else '/-/healthy'), timeout=5); ok(f"{name} answers")
    except Exception as e: warn(f"{name} unavailable ({url}): {str(e)[:80]}")

head("5. Consistency of the description")
vmids = {n.get('vmid') for n in cfg.get('nodes', [])}
for s in site.get('services', []):
    b = s.get('backend', {})
    if b.get('kind') == 'guest' and vmids and b.get('vmid') not in vmids: warn(f"services: {s.get('domain')} → CT/VM {b.get('vmid')}, which is not in inventory.json")
gw = site.get('gateway', {})
if gw.get('vmid') and vmids and gw['vmid'] not in vmids: err(f"gateway.vmid={gw['vmid']} is not in inventory.json")
if mods.get('flows', True) is not False and not gw.get('ips'): warn("flows is enabled but gateway.ips is empty — gateway addresses will not be recognised")
if not errors: ok("no contradictions found")

head(f"\nTotal: {errors} errors, {warnings} warnings")
sys.exit(1 if errors else 0)
