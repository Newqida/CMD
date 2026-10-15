#!/usr/bin/env python3
"""Автообнаружение площадки: по Proxmox и Prometheus собирает черновик site.json.

    scripts/discover.py --prometheus http://HOST:9090 [--loki URL] [--alertmanager URL]   # печатает черновик
    scripts/discover.py ... --write        # записать site.json, если его ещё нет
    scripts/discover.py ... --report       # только список «что найдено / чего нет», без JSON

Что определяется само: имя сервера в Prometheus, его модель → шаблон, сетевые порты, пул ZFS, полка и её метка,
свитчи и число портов, какие модули включить (по наличию метрик). Что остаётся человеку: шлюз, публичные сайты,
имена и MAC устройств, платы в слотах — в черновике эти поля пустые. Секреты не читаются и не печатаются,
кроме токена Proxmox из .env для запроса к API.
"""
import argparse, json, os, re, ssl, sys, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CTX = ssl.create_default_context(); CTX.check_hostname = False; CTX.verify_mode = ssl.CERT_NONE
ap = argparse.ArgumentParser()
ap.add_argument('--prometheus', default=os.environ.get('PROMETHEUS_URL', ''))
ap.add_argument('--loki', default=os.environ.get('LOKI_URL', ''))
ap.add_argument('--alertmanager', default=os.environ.get('ALERTMANAGER_URL', ''))
ap.add_argument('--write', action='store_true'); ap.add_argument('--report', action='store_true')
args = ap.parse_args()
found, missing = [], []

def env_file():
    env = dict(os.environ)
    p = os.path.join(ROOT, '.env')
    if os.path.exists(p):
        for ln in open(p):
            ln = ln.strip()
            if ln and not ln.startswith('#') and '=' in ln:
                k, v = ln.split('=', 1); env.setdefault(k, v.strip().strip('"'))
    return env

def get(url, headers=None, timeout=6):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=timeout, context=CTX) as r:
        return json.loads(r.read().decode())

PROM = args.prometheus.rstrip('/')
# вход в Prometheus, если он закрыт паролем (PROMETHEUS_USER / PROMETHEUS_PASSWORD в .env)
def prom_auth():
    u, p = env.get('PROMETHEUS_USER', ''), env.get('PROMETHEUS_PASSWORD', '')
    if not (u and p): return {}
    import base64
    return {'Authorization': 'Basic ' + base64.b64encode(f"{u}:{p}".encode()).decode()}
def q(expr):
    if not PROM: return []
    try: return get(f"{PROM}/api/v1/query?" + urllib.parse.urlencode({'query': expr}), headers=prom_auth())['data']['result']
    except Exception: return []

templates = {}
tdir = os.path.join(ROOT, 'app', 'src', 'devices', 'templates')
for f in sorted(os.listdir(tdir)):
    if f.endswith('.json'):
        t = json.load(open(os.path.join(tdir, f))); templates[t['id']] = t

def by_model(kind, model):
    for t in templates.values():
        if t['kind'] == kind and t.get('match') and model and re.search(t['match'], model, re.I): return t['id']
    return None

env = env_file()
node = env.get('PROXMOX_NODE', '')
site = {
    '_comment': 'Черновик от scripts/discover.py. Пустые поля (шлюз, сайты, устройства, платы в слотах) заполните по образцу site.example.json.',
    'host': {'name': node, 'displayName': node, 'ip': env.get('PROXMOX_HOST', ''), 'prometheusInstance': ''},
    'prometheus': {'url': PROM}, 'alertmanager': {'url': args.alertmanager}, 'loki': {'url': args.loki},
    'modules': {}, 'rack': [],
    'gateway': {'vmid': 0, 'sshHost': '', 'ips': [], 'zones': []},
    'devices': [], 'services': [], 'portNames': {}, 'stack': {},
    'power': {'blockedVmids': []},
    'external': {'cloudflare': {'domain': ''}, 'zerotier': {'network': ''}, 'idrac': {'ip': ''}},
}

# ── Proxmox ──
if env.get('PROXMOX_HOST') and env.get('PROXMOX_TOKEN_SECRET'):
    try:
        base = f"https://{env['PROXMOX_HOST']}:{env.get('PROXMOX_PORT', '8006')}/api2/json"
        st = get(f"{base}/nodes/{node}/status", {'Authorization': f"PVEAPIToken={env['PROXMOX_TOKEN_ID']}={env['PROXMOX_TOKEN_SECRET']}"})['data']
        site['host'].update({'cpuModel': f"{st['cpuinfo']['model']} x{st['cpuinfo'].get('sockets', 1)}",
                             'ram': f"{round(st['memory']['total'] / 2**30)} GB", 'pveVer': st.get('pveversion', '').split('/')[1] if '/' in st.get('pveversion', '') else ''})
        found.append(f"Proxmox: узел {node}, {site['host']['cpuModel']}, {site['host']['ram']}")
    except Exception as e:
        missing.append(f"Proxmox API не ответил ({str(e)[:80]}) — проверьте адрес и токен в .env")
else:
    missing.append("Proxmox: нет адреса или токена в .env")

# ── Prometheus ──
MODULE_METRIC = {m['id']: m['check'] for m in json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'app/src/modules/modules.json'))) if m.get('check')}
HINT = {'ipmi': 'ipmi_exporter на сервере', 'smart': 'smartctl_exporter на сервере', 'enclosure': 'deploy/install-exporter.sh hw-textfile (сервер с полкой)',
        'switch': 'deploy/install-exporter.sh sw-textfile (нужен SNMP на свитче)', 'flows': 'deploy/install-exporter.sh flow-exporter (на шлюзе)',
        'gateway': 'nginx-prometheus-exporter на шлюзе', 'security': 'fail2ban_exporter на шлюзе', 'probes': 'blackbox_exporter'}
if not PROM:
    missing.append("Prometheus не задан — будут работать только данные из Proxmox (гости, питание, бэкапы)")
    site['modules'] = {m: False for m in list(MODULE_METRIC) + ['cloudflare', 'zerotier']}
elif not q('up'):
    missing.append(f"Prometheus не отвечает ({PROM})")
    site['modules'] = {m: False for m in list(MODULE_METRIC) + ['cloudflare', 'zerotier']}
else:
    found.append(f"Prometheus: целей {len(q('up'))}")
    for m, expr in MODULE_METRIC.items():
        on = len(q(expr)) > 0
        site['modules'][m] = on
        (found if on else missing).append(f"модуль {m}: " + ("метрики есть — включён" if on else f"метрик нет — выключен; чтобы включить: {HINT[m]}"))
    site['modules']['cloudflare'] = bool(env.get('CLOUDFLARE_API_TOKEN'))
    site['modules']['zerotier'] = bool(env.get('ZEROTIER_API_TOKEN'))

    # сервер: instance node_exporter — по имени узла, иначе единственный/первый
    unames = q('node_uname_info')
    inst = next((r['metric']['instance'] for r in unames if r['metric'].get('nodename') == node), None)
    if not inst and unames:
        missing.append(f"node_exporter с именем узла «{node}» не найден — в rack указан первый попавшийся, проверьте metrics.instance")
        inst = unames[0]['metric']['instance']
    if inst:
        site['host']['prometheusInstance'] = inst
        dmi = q(f'node_dmi_info{{instance="{inst}"}}')
        model = (dmi[0]['metric'].get('product_name', '') if dmi else '')
        vendor = (dmi[0]['metric'].get('system_vendor', '') if dmi else '')
        tpl = by_model('server', model) or 'generic-server-1u'
        nics = sorted({r['metric']['device'] for r in q(f'node_network_info{{instance="{inst}"}}')
                       if re.match(r'^(eno|enp|ens|eth|em)[0-9a-z]+$', r['metric'].get('device', '')) and '.' not in r['metric']['device']},
                      key=lambda d: [int(x) if x.isdigit() else x for x in re.split(r'(\d+)', d)])
        encs = {}
        for r in q(f'count by (enclosure) (homelab_enclosure_bay{{instance="{inst}"}})'): encs[r['metric']['enclosure']] = int(float(r['value'][1]))
        srv_enc = next((k for k, v in encs.items() if v < 12), None)
        ipmi = q('ipmi_up')
        entry = {'device': 'server', 'template': tpl, 'title': (f"{vendor} {model}".strip() or node),
                 'metrics': {'instance': inst, 'nics': nics[:templates[tpl]['back']['nics']['count']] or nics, 'sysDisk': 'sda'}}
        if ipmi: entry['metrics']['ipmiJob'] = ipmi[0]['metric'].get('job', 'ipmi')
        if srv_enc: entry['metrics']['enclosure'] = srv_enc
        site['rack'].append(entry)
        found.append(f"сервер: {entry['title']} → шаблон {tpl}" + ("" if by_model('server', model) else " (точного шаблона нет — взят обобщённый)") + f", порты {', '.join(entry['metrics']['nics']) or '—'}")
        if len(by := [t for t in templates.values() if t['kind'] == 'server' and t.get('match') and model and re.search(t['match'], model, re.I)]) > 1:
            missing.append(f"для «{model}» есть несколько шаблонов ({', '.join(t['id'] for t in by)}) — выберите по числу отсеков")
        pools = sorted({r['metric']['zpool'] for r in q(f'node_zfs_zpool_state{{instance="{inst}"}}')})
        data_pools = [p for p in pools if p != 'rpool'] or pools
        for label, n in encs.items():
            if n < 12: continue
            st = next((t['id'] for t in templates.values() if t['kind'] == 'shelf' and t['front']['bays']['count'] == n), 'generic-shelf-24')
            site['rack'].append({'device': label, 'template': st, 'attachedTo': 'server', 'metrics': {'enclosure': label}, 'pool': data_pools[0] if data_pools else ''})
            found.append(f"дисковая полка: метка {label}, отсеков {n} → шаблон {st}")
    else:
        missing.append("node_exporter сервера не найден в Prometheus — схема железа будет пустой")

    for r in q('count by (switch) (homelab_switch_port_up)'):
        name, n = r['metric'].get('switch', 'switch'), int(float(r['value'][1]))
        st = next((t['id'] for t in templates.values() if t['kind'] == 'switch' and t['ports']['count'] + len([p for p in t['uplinks']['ports'] if p > t['ports']['count']]) == n), None) \
            or ('generic-switch-48' if n > 26 else 'generic-switch-24')
        site['rack'].insert(0, {'device': name, 'template': st, 'title': name, 'metrics': {'switch': name}})
        found.append(f"свитч: {name}, портов {n} → шаблон {st}")

for label, todo in (('шлюз (gateway)', 'vmid, адреса, sshHost, сети'), ('устройства (devices)', 'роутер, свитч, сервер — имена, IP, MAC'),
                    ('публичные сайты (services)', 'домен → гость и порт'), ('платы в слотах (rack[].cards)', 'какой HBA в каком слоте')):
    missing.append(f"заполнить руками — {label}: {todo}")

if True:
    out = sys.stdout if (args.report or args.write) else sys.stderr
    print("Найдено:", file=out); [print(f"  + {x}", file=out) for x in found]
    print("Не хватает / на вашей стороне:", file=out); [print(f"  - {x}", file=out) for x in missing]
if args.report: sys.exit(0)
text = json.dumps(site, ensure_ascii=False, indent=2) + '\n'
if args.write:
    path = os.path.join(ROOT, 'site.json')
    if os.path.exists(path): sys.exit("site.json уже существует — не перезаписываю (удалите его или запустите без --write)")
    open(path, 'w').write(text); print(f"site.json записан: {path}")
else:
    print(text)
