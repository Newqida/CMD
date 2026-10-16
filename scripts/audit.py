#!/usr/bin/env python3
"""
Command-Center infrastructure audit.

Queries the Proxmox API (and Prometheus, if available) and generates
the topology in inventory.json — the single source of truth for the dashboard.

Idea (portability): on a new server it is enough to
    1. fill in .env (PROXMOX_* etc.)
    2. run `scripts/audit.sh`
    3. start the container
No code changes — the map/overview are built from inventory.json.

Filled in automatically:
  - nodes[]  : vmid, name, type, status, vlan (tag from net0), ip (from net0), instance
  - vlans[]  : from the unique VLAN tags + subnet from the IP (names are taken from
               the existing inventory.json if already set)

NOT touched (curated by hand and merged on top):
  - host / prometheus / alertmanager / external / power
  - the domain of nodes (overlay from Cloudflare/Prisma)

Dependencies: stdlib only. Secrets are read from the environment (audit.sh exports .env).
"""

import base64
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
        sys.exit(f"[audit] missing required environment variable: {key}")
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
        # Config for VLAN/IP (net0). qemu has net0 too.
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


# ---------- Prometheus (instance names for bandwidth matching) ----------
# Ask Prometheus directly:
# which instances serve node_exporter.

def enrich_instances(nodes, prom_url):
    url = os.environ.get("PROMETHEUS_URL") or prom_url or ""
    if not url:
        return nodes
    headers = {}
    user, password = os.environ.get("PROMETHEUS_USER"), os.environ.get("PROMETHEUS_PASSWORD")
    if user and password:
        headers["Authorization"] = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()
    try:
        q = urllib.parse.quote("node_uname_info")
        res = http_get_json(f"{url}/api/v1/query?query={q}", headers)
        uname = {r["metric"]["instance"]: r["metric"].get("nodename", "") for r in res["data"]["result"]}
        targets = http_get_json(f"{url}/api/v1/targets?state=active", headers)["data"]["activeTargets"]
        addr = {t["labels"].get("instance"): t.get("scrapeUrl", "").split("//")[-1].split("/")[0].rsplit(":", 1)[0]
                for t in targets if t["labels"].get("instance") in uname}
    except Exception as e:  # noqa: BLE001
        print(f"[audit] warn: Prometheus unavailable ({url}): {e} — skipping instances", file=sys.stderr)
        return
    # a node_exporter instance of a CT/VM: by its scrape address (the CT/VM IP), else by the host name
    # inside it, else by the "ct<vmid>-" naming convention
    for n in nodes:
        match = next((i for i, a in addr.items() if n.get("ip") and a == n["ip"]), None) \
            or next((i for i, h in uname.items() if h and h == n["name"]), None) \
            or next((i for i in uname if i.startswith(f"ct{n['vmid']}-")), None)
        if match:
            n["instance"] = match


# ---------- VLANs ----------

DEFAULT_VLAN_NAMES = {
    0: "Management", 1: "Main LAN", 10: "Monitoring",
    20: "Servers", 30: "Services", 40: "DevOps", 99: "Isolated",
}


def build_vlans(nodes, prev_vlans):
    # Curated names from the existing inventory.json win; otherwise —
    # known defaults; otherwise — "VLAN N".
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
    # fallback to inventory.example.json as the base template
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

    inv = dict(prev)  # keep host/external/prometheus/power/etc.
    inv["nodes"] = nodes
    inv["vlans"] = vlans

    OUT_PATH.write_text(json.dumps(inv, indent=2, ensure_ascii=False) + "\n")
    running = sum(1 for n in nodes if n["status"] == "running")
    print(f"[audit] → {OUT_PATH}")
    print(f"[audit] nodes: {len(nodes)} ({running} running), vlans: {len(vlans)}")


if __name__ == "__main__":
    main()
