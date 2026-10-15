#!/usr/bin/env python3
"""
Command-Center infrastructure audit.

Опрашивает Proxmox API (и, если доступен, Prometheus) и генерирует
топологию в inventory.json — единый источник правды для дашборда.

Идея (портируемость): на новом сервере достаточно
    1. заполнить .env (PROXMOX_* и т.д.)
    2. запустить `scripts/audit.sh`
    3. поднять контейнер
Никакой правки TSX — карта/overview строятся из inventory.json.

Что заполняется автоматически:
  - nodes[]  : vmid, name, type, status, vlan (tag из net0), ip (из net0), instance
  - vlans[]  : из уникальных VLAN-тегов + подсеть из IP (имена берём из
               существующего inventory.json, если уже заданы)

Что НЕ трогаем (курируется руками и мержится поверх):
  - host / prometheus / alertmanager / external / power
  - domain у нод (overlay из Cloudflare/Prisma)

Зависимости: только stdlib. Секреты читаются из окружения (audit.sh экспортит .env).
"""

import json
import os
import re
import ssl
import sys
import urllib.parse
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_PATH = Path(os.environ.get("INVENTORY_PATH", REPO_ROOT / "inventory.json"))

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE  # Proxmox self-signed cert


def env(key, default=None, required=False):
    v = os.environ.get(key, default)
    if required and not v:
        sys.exit(f"[audit] отсутствует обязательная переменная окружения: {key}")
    return v


def http_get_json(url, headers, timeout=10):
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
        return json.loads(r.read().decode())


# ---------- Proxmox ----------

def pve_client():
    host = env("PROXMOX_HOST", required=True)
    port = env("PROXMOX_PORT", "8006")
    tid = env("PROXMOX_TOKEN_ID", required=True)
    secret = env("PROXMOX_TOKEN_SECRET", required=True)
    base = f"https://{host}:{port}/api2/json"
    auth = {"Authorization": f"PVEAPIToken={tid}={secret}"}
    return base, auth


def parse_net(cfg_net):
    """net0 = 'name=eth0,bridge=vmbr0,ip=<ip>,tag=30,...' → (vlan, ip)."""
    vlan = None
    ip = None
    for part in cfg_net.split(","):
        if part.startswith("tag="):
            try:
                vlan = int(part[4:])
            except ValueError:
                pass
        elif part.startswith("ip=") and part[3:] not in ("dhcp", "auto"):
            ip = part[3:].split("/")[0]
    return vlan, ip


def collect_nodes(base, auth, node):
    res = http_get_json(f"{base}/cluster/resources?type=vm", auth)["data"]
    nodes = []
    for r in sorted(res, key=lambda x: x["vmid"]):
        vmid = r["vmid"]
        vtype = r["type"]  # 'lxc' | 'qemu'
        entry = {
            "vmid": vmid,
            "name": r.get("name", str(vmid)),
            "type": vtype,
            "status": r.get("status"),
            "vlan": None,
            "ip": None,
            "domain": None,
            "instance": None,
        }
        # Конфиг за VLAN/IP (net0). qemu тоже имеет net0.
        try:
            cfg = http_get_json(f"{base}/nodes/{node}/{vtype}/{vmid}/config", auth)["data"]
            net0 = cfg.get("net0", "")
            if net0:
                vlan, ip = parse_net(net0)
                entry["vlan"] = vlan
                entry["ip"] = ip
        except Exception as e:  # noqa: BLE001
            print(f"[audit] warn: config {vtype}/{vmid}: {e}", file=sys.stderr)
        nodes.append(entry)
    return nodes


# ---------- Prometheus (instance-имена для матчинга bandwidth) ----------
# Раньше брали из aggregator aggregator (fast.bandwidth); aggregator выведен 2026-10-05 —
# спрашиваем Prometheus напрямую: какие instance отдают node_exporter.

def enrich_instances(nodes, prom_url):
    url = os.environ.get("PROMETHEUS_URL") or prom_url or ""
    if not url:
        return nodes
    try:
        q = urllib.parse.quote("count by (instance) (node_uname_info)")
        res = http_get_json(f"{url}/api/v1/query?query={q}", {})
        insts = [r["metric"]["instance"] for r in res["data"]["result"]]
    except Exception as e:  # noqa: BLE001
        print(f"[audit] warn: Prometheus недоступен ({url}): {e} — instance пропускаю", file=sys.stderr)
        return
    for n in nodes:
        pref = f"ct{n['vmid']}-"
        match = next((i for i in insts if i.startswith(pref)), None)
        if match:
            n["instance"] = match


# ---------- VLANs ----------

DEFAULT_VLAN_NAMES = {
    0: "Management", 1: "Main LAN", 10: "Monitoring",
    20: "Servers", 30: "Services", 40: "DevOps", 99: "Isolated",
}


def build_vlans(nodes, prev_vlans):
    # Курируемые имена из существующего inventory.json побеждают; иначе —
    # известные дефолты; иначе — «VLAN N».
    prev_names = {v["id"]: v["name"] for v in prev_vlans}
    seen = {}
    for n in nodes:
        vl = n["vlan"]
        if vl is None:
            continue
        if vl not in seen and n["ip"]:
            octets = n["ip"].split(".")
            seen[vl] = f"{octets[0]}.{octets[1]}.{vl if vl else octets[2]}.0/24"
        seen.setdefault(vl, None)
    out = []
    for vl in sorted(seen):
        out.append({
            "id": vl,
            "name": prev_names.get(vl) or DEFAULT_VLAN_NAMES.get(vl, f"VLAN {vl}"),
            "subnet": seen[vl] or f"192.168.{vl}.0/24",
        })
    return out


# ---------- Merge & write ----------

def load_prev():
    if OUT_PATH.exists():
        try:
            return json.loads(OUT_PATH.read_text())
        except Exception:  # noqa: BLE001
            pass
    # fallback к inventory.example.json как базовому шаблону
    ex = REPO_ROOT / "inventory.example.json"
    if ex.exists():
        try:
            return json.loads(ex.read_text())
        except Exception:  # noqa: BLE001
            pass
    return {}


def main():
    base, auth = pve_client()
    node = env("PROXMOX_NODE", "")

    print(f"[audit] Proxmox {base} node={node}")
    nodes = collect_nodes(base, auth, node)

    prev = load_prev()
    enrich_instances(nodes, prev.get("prometheus", {}).get("url"))
    vlans = build_vlans(nodes, prev.get("vlans", []))

    inv = dict(prev)  # сохраняем host/external/prometheus/power/etc.
    inv["nodes"] = nodes
    inv["vlans"] = vlans

    OUT_PATH.write_text(json.dumps(inv, indent=2, ensure_ascii=False) + "\n")
    running = sum(1 for n in nodes if n["status"] == "running")
    print(f"[audit] → {OUT_PATH}")
    print(f"[audit] nodes: {len(nodes)} ({running} running), vlans: {len(vlans)}")


if __name__ == "__main__":
    main()
