#!/usr/bin/env python3
"""Проверка площадки CMD: конфиги читаются, шаблоны существуют, источники данных отвечают.

    scripts/check-site.py            # из корня проекта; читает .env, site.json, inventory.json
Код возврата 0 — ошибок нет (предупреждения допустимы), 1 — есть ошибки. Секреты не печатаются.
"""
import json, os, ssl, sys, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CTX = ssl.create_default_context(); CTX.check_hostname = False; CTX.verify_mode = ssl.CERT_NONE
errors = warnings = 0

def ok(m): print(f"  ok    {m}")
def warn(m):
    global warnings; warnings += 1; print(f"  WARN  {m}")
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

print("1. Файлы")
env = load_env(os.path.join(ROOT, '.env'))
if not env: err(".env не найден или пуст — запустите ./install.sh")
for k in ('POSTGRES_PASSWORD', 'NEXTAUTH_SECRET', 'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'PROXMOX_HOST', 'PROXMOX_TOKEN_ID', 'PROXMOX_TOKEN_SECRET', 'PROXMOX_NODE'):
    v = env.get(k, '')
    if not v: err(f".env: не задано {k}")
    elif any(x in v.lower() for x in ('changeme', 'your-', 'generate_with')): err(f".env: {k} — осталась заготовка из примера")
if env and not errors: ok(".env: обязательные значения заданы")
mode = oct(os.stat(os.path.join(ROOT, '.env')).st_mode & 0o777) if os.path.exists(os.path.join(ROOT, '.env')) else ''
if mode and mode != '0o600': warn(f".env доступен другим пользователям ({mode}) — chmod 600 .env")

site = {}
try:
    site = json.load(open(os.path.join(ROOT, 'site.json'))); ok("site.json читается")
except FileNotFoundError: err("site.json не найден — скопируйте site.example.json")
except json.JSONDecodeError as e: err(f"site.json: ошибка JSON — {e}")
try:
    inv = json.load(open(os.path.join(ROOT, 'inventory.json'))); ok(f"inventory.json читается ({len(inv.get('nodes', []))} гостей)")
except FileNotFoundError: inv = {}; warn("inventory.json не найден — запустите scripts/audit.sh")
except json.JSONDecodeError as e: inv = {}; err(f"inventory.json: ошибка JSON — {e}")
cfg = {**inv, **site}

print("2. Шаблоны устройств")
tdir = os.path.join(ROOT, 'app', 'src', 'devices', 'templates')
templates = {}
for f in sorted(os.listdir(tdir)):
    if f.endswith('.json'):
        t = json.load(open(os.path.join(tdir, f))); templates[t['id']] = t['kind']
kinds = {}
for r in site.get('rack', []):
    t = r.get('template')
    if t not in templates: err(f"rack: шаблона «{t}» нет в app/src/devices/templates"); continue
    kinds[templates[t]] = kinds.get(templates[t], 0) + 1
    ok(f"rack: {r.get('title') or r.get('device')} → {t} ({templates[t]})")
devs = [r.get('device') for r in site.get('rack', [])]
for d in sorted({d for d in devs if devs.count(d) > 1}): err(f"rack: device «{d}» повторяется — у каждого устройства должен быть свой")
srv_ids = {r.get('device') for r in site.get('rack', []) if templates.get(r.get('template')) == 'server'}
for r in site.get('rack', []):
    if r.get('attachedTo') and r['attachedTo'] not in srv_ids: err(f"rack {r.get('device')}: attachedTo=«{r['attachedTo']}» — такого сервера в rack нет")
_jobs = {}
for r in site.get('rack', []):
    if templates.get(r.get('template')) == 'server':
        me = r.get('metrics') or {}
        if not me.get('ipmiInstance'): _jobs.setdefault(me.get('ipmiJob', 'ipmi'), []).append(r.get('device'))
for job, ds in _jobs.items():
    if len(ds) > 1: warn(f"rack: серверы {', '.join(ds)} делят job «{job}» без metrics.ipmiInstance — показания BMC получит только {ds[0]}")
if kinds.get('switch', 0) > 1:
    for r in site.get('rack', []):
        if templates.get(r.get('template')) == 'switch' and not (r.get('metrics') or {}).get('switch'): err(f"rack {r.get('device')}: свитчей несколько — задайте metrics.switch (SNMP_NAME этого свитча)")
if not site.get('rack'): warn("rack пуст — схема железа будет пустой")

print("3. Proxmox")
if env.get('PROXMOX_HOST') and env.get('PROXMOX_TOKEN_SECRET'):
    try:
        base = f"https://{env['PROXMOX_HOST']}:{env.get('PROXMOX_PORT', '8006')}/api2/json"
        r = get(f"{base}/nodes", {'Authorization': f"PVEAPIToken={env['PROXMOX_TOKEN_ID']}={env['PROXMOX_TOKEN_SECRET']}"})
        names = [n['node'] for n in r.get('data', [])]
        (ok if env.get('PROXMOX_NODE') in names else err)(f"API отвечает, узлы: {', '.join(names)}; PROXMOX_NODE={env.get('PROXMOX_NODE')}")
    except Exception as e: err(f"API недоступен или токен не подходит: {str(e)[:120]}")
else: warn("пропущено — нет PROXMOX_HOST / токена")

print("4. Prometheus и модули")
prom = (cfg.get('prometheus') or {}).get('url', '')
# вход в Prometheus, если он закрыт паролем (PROMETHEUS_USER / PROMETHEUS_PASSWORD в .env)
def prom_auth():
    u, p = env.get('PROMETHEUS_USER', ''), env.get('PROMETHEUS_PASSWORD', '')
    if not (u and p): return {}
    import base64
    return {'Authorization': 'Basic ' + base64.b64encode(f"{u}:{p}".encode()).decode()}
def q(expr):
    r = get(f"{prom}/api/v1/query?" + urllib.parse.urlencode({'query': expr}), headers=prom_auth())
    return r['data']['result']
# модуль → выражение, которое должно вернуть хотя бы один ряд (общий реестр: app/src/modules/modules.json)
MODULE_METRIC = {m['id']: m['check'] for m in json.load(open(os.path.join(ROOT, 'app/src/modules/modules.json'))) if m.get('check')}
mods = site.get('modules', {})
if not prom: err("prometheus.url не задан (site.json или inventory.json)")
else:
    try:
        up = q('up'); ok(f"Prometheus отвечает: целей {len(up)}, недоступно {sum(1 for r in up if r['value'][1] == '0')}")
        for m, expr in MODULE_METRIC.items():
            on = mods.get(m, True) is not False
            try: have = len(q(expr)) > 0
            except Exception: have = False
            if on and have: ok(f"модуль {m}: метрики есть")
            elif on and not have: err(f"модуль {m} включён, но метрик нет ({expr}) — установите сборщик или выключите модуль в site.json")
            elif have: warn(f"модуль {m} выключен, хотя метрики есть — можно включить")
        for r in site.get('rack', []):
            me = r.get('metrics') or {}
            if templates.get(r.get('template')) == 'server' and not me.get('instance'): err(f"rack {r.get('device')}: не задано metrics.instance — метка instance у node_exporter сервера (см. up{{job=~\".*node.*\"}} в Prometheus)")
            if me.get('instance') and not q(f'node_uname_info{{instance="{me["instance"]}"}}'): err(f"rack {r.get('device')}: нет node_exporter с instance=\"{me['instance']}\"")
            if me.get('enclosure') and mods.get('enclosure', True) and not q(f'homelab_enclosure_bay{{enclosure="{me["enclosure"]}"}}'): err(f"rack {r.get('device')}: нет отсеков с enclosure=\"{me['enclosure']}\"")
            if r.get('pool') and not q(f'node_zfs_zpool_state{{zpool="{r["pool"]}"}}'): warn(f"rack {r.get('device')}: пул «{r['pool']}» не найден в метриках")
    except Exception as e: err(f"Prometheus недоступен ({prom}): {str(e)[:120]}")
for name, key in (('Loki', 'loki'), ('Alertmanager', 'alertmanager')):
    url = (cfg.get(key) or {}).get('url', '')
    if not url: warn(f"{name}: адрес не задан"); continue
    try:
        urllib.request.urlopen(url + ('/loki/api/v1/labels' if key == 'loki' else '/-/healthy'), timeout=5); ok(f"{name} отвечает")
    except Exception as e: warn(f"{name} недоступен ({url}): {str(e)[:80]}")

print("5. Связность описания")
vmids = {n.get('vmid') for n in cfg.get('nodes', [])}
for s in site.get('services', []):
    b = s.get('backend', {})
    if b.get('kind') == 'guest' and vmids and b.get('vmid') not in vmids: warn(f"services: {s.get('domain')} → гость {b.get('vmid')}, которого нет в inventory.json")
gw = site.get('gateway', {})
if gw.get('vmid') and vmids and gw['vmid'] not in vmids: err(f"gateway.vmid={gw['vmid']} нет в inventory.json")
if mods.get('flows', True) is not False and not gw.get('ips'): warn("flows включён, но gateway.ips пуст — адреса шлюза не будут распознаны")
if not errors: ok("противоречий не найдено")

print(f"\nИтог: ошибок {errors}, предупреждений {warnings}")
sys.exit(1 if errors else 0)
