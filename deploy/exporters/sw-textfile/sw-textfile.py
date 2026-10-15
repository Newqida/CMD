#!/usr/bin/env python3
"""sw-textfile.py — managed switch ports over SNMP for the node_exporter textfile collector.

Source: deploy/exporters/sw-textfile/sw-textfile.py -> /usr/local/bin/sw-textfile.py on the host,
sw-textfile.timer (every minute) -> /var/lib/node_exporter/textfile/homelab_switch.prom
Settings — /etc/default/sw-textfile (root 0600): SNMP_HOST, SNMP_COMMUNITY (read-only), SNMP_NAME, SNMP_PORTS.

  homelab_switch_up{switch}                       1 = the switch answered over SNMP
  homelab_switch_uptime_seconds{switch}
  homelab_switch_port_up{switch,port}             ifOperStatus (1 = link up)
  homelab_switch_port_speed_mbps{switch,port}     ifHighSpeed
  homelab_switch_port_bytes_total{switch,port,dir}   ifHCInOctets / ifHCOutOctets (dir=in|out, from the port's point of view)
  homelab_switch_port_errors_total{switch,port,dir}  ifInErrors / ifOutErrors
  homelab_switch_port_macs{switch,port}           number of MACs learned on the port (FDB)
  homelab_switch_fdb{switch,port,mac,ip,name,vendor}  1 — MAC on the port (only ports with ≤ 12 MACs); ip — from the host ARP table,
                                                   name — Proxmox CT/VM / own interface / DNS, vendor — by OUI (ieee-data)
"""
import glob
import os
import socket
import re
import subprocess
import sys
import tempfile

OUT = "/var/lib/node_exporter/textfile/homelab_switch.prom"
CONF = "/etc/default/sw-textfile"


def load(path):
    c = {}
    for ln in open(path):
        if "=" in ln and not ln.lstrip().startswith("#"):
            k, v = ln.strip().split("=", 1)
            c[k] = v.strip().strip('"')
    return c


# One switch — /etc/default/sw-textfile. More switches — one file each in /etc/default/sw-textfile.d/*.conf
# (same keys; every switch has its own SNMP_NAME — it becomes the switch label and goes into site.json: rack[].metrics.switch).
CONFS = [load(f) for f in ([CONF] if os.path.exists(CONF) else []) + sorted(glob.glob(CONF + ".d/*.conf"))]
CONFS = [c for c in CONFS if c.get("SNMP_HOST")]
if not CONFS:
    sys.exit("sw-textfile: set SNMP_HOST in " + CONF)
HOST = NAME = COMMUNITY = ""
PORTS = range(0)

lines = []


def emit(name, labels, value):
    lab = ",".join(f'{k}="{v}"' for k, v in {"switch": NAME, **labels}.items())
    lines.append(f"homelab_switch_{name}{{{lab}}} {value}")


def walk(oid):
    """-> {suffix: value string}"""
    try:
        out = subprocess.run(["snmpbulkwalk", "-v2c", "-c", COMMUNITY, "-On", "-t", "3", "-r", "1", HOST, oid],
                             capture_output=True, text=True, timeout=25).stdout
    except Exception:  # noqa: BLE001
        return {}
    res = {}
    for ln in out.splitlines():
        m = re.match(r"\.%s\.(\S+) = \w+: (.*)$" % re.escape(oid), ln)
        if m:
            res[m.group(1)] = m.group(2).strip().strip('"')
    return res


def num(v):
    m = re.search(r"-?\d+", v or "")
    return int(m.group(0)) if m else 0


# ── who is behind a MAC: address from the host ARP table, Proxmox CT/VM name, DNS name, vendor by OUI ──
def _arp():
    out = {}
    try:
        for ln in subprocess.run(["ip", "-4", "neigh"], capture_output=True, text=True, timeout=5).stdout.splitlines():
            m = re.match(r"(\S+) dev \S+ lladdr ([0-9a-f:]{17})", ln)
            if m:
                out[m.group(2)] = m.group(1)
    except Exception:  # noqa: BLE001
        pass
    return out


def _guests():
    out = {}
    for f in glob.glob("/etc/pve/lxc/*.conf") + glob.glob("/etc/pve/qemu-server/*.conf"):
        vmid = os.path.basename(f).split(".")[0]
        kind = "CT" if "/lxc/" in f else "VM"
        name = ""
        try:
            text = open(f).read().split("\n[")[0]          # without snapshots
        except OSError:
            continue
        m = re.search(r"^(?:hostname|name): (\S+)", text, re.M)
        if m:
            name = m.group(1)
        for mac in re.findall(r"(?:hwaddr=|virtio=|e1000=|vmxnet3=|rtl8139=)([0-9A-Fa-f:]{17})", text):
            out[mac.lower()] = f"{kind} {vmid} {name}".strip()
    for nic in glob.glob("/sys/class/net/*/address"):
        try:
            mac = open(nic).read().strip().lower()
        except OSError:
            continue
        dev = nic.split("/")[-2]
        if mac and mac != "00:00:00:00:00:00" and not dev.startswith(("veth", "tap", "fwbr", "fwpr", "fwln", "lo")):
            out.setdefault(mac, f"{socket.gethostname()} · {dev}")
    return out


_OUI = None
def _vendor(mac):
    global _OUI
    if int(mac[1], 16) & 2:
        return "random"                                  # locally administered (random) MAC: phones, virtual networks
    if _OUI is None:
        _OUI = {}
        try:
            for ln in open("/usr/share/ieee-data/oui.txt", errors="ignore"):
                if "(hex)" in ln:
                    k, _, v = ln.partition("(hex)")
                    _OUI[k.strip().replace("-", ":").lower()] = v.strip()
        except OSError:
            pass
    return _OUI.get(mac[:8], "")


def _dns(ip):
    try:
        out = subprocess.run(["getent", "hosts", ip], capture_output=True, text=True, timeout=2).stdout.split()
        return out[1] if len(out) > 1 else ""
    except Exception:  # noqa: BLE001
        return ""


def poll():
    oper = walk("1.3.6.1.2.1.2.2.1.8") if COMMUNITY else {}
    if not oper:
        emit("up", {}, 0)
    else:
        emit("up", {}, 1)
        try:
            up = subprocess.run(["snmpget", "-v2c", "-c", COMMUNITY, "-Ovt", HOST, "1.3.6.1.2.1.1.3.0"],
                                capture_output=True, text=True, timeout=10).stdout
            emit("uptime_seconds", {}, num(up) // 100)
        except Exception:  # noqa: BLE001
            pass
        speed = walk("1.3.6.1.2.1.31.1.1.1.15")
        hin, hout = walk("1.3.6.1.2.1.31.1.1.1.6"), walk("1.3.6.1.2.1.31.1.1.1.10")
        ein, eout = walk("1.3.6.1.2.1.2.2.1.14"), walk("1.3.6.1.2.1.2.2.1.20")
        fdb = walk("1.3.6.1.2.1.17.4.3.1.2")

        macs = {}
        for suffix, port in fdb.items():
            p = num(port)
            if p in PORTS:
                mac = ":".join(f"{int(o):02x}" for o in suffix.split("."))
                macs.setdefault(p, []).append(mac)

        for p in PORTS:
            s = str(p)
            emit("port_up", {"port": p}, 1 if num(oper.get(s)) == 1 else 0)
            emit("port_speed_mbps", {"port": p}, num(speed.get(s)))
            emit("port_bytes_total", {"port": p, "dir": "in"}, num(hin.get(s)))
            emit("port_bytes_total", {"port": p, "dir": "out"}, num(hout.get(s)))
            emit("port_errors_total", {"port": p, "dir": "in"}, num(ein.get(s)))
            emit("port_errors_total", {"port": p, "dir": "out"}, num(eout.get(s)))
            emit("port_macs", {"port": p}, len(macs.get(p, [])))
            if 0 < len(macs.get(p, [])) <= 12:
                for mac in sorted(macs[p]):
                    ip = ARP.get(mac, "")
                    name = GUESTS.get(mac) or (_dns(ip) if ip else "")
                    emit("fdb", {"port": p, "mac": mac, "ip": ip, "name": name, "vendor": _vendor(mac)}, 1)


ARP, GUESTS = _arp(), _guests()
for conf in CONFS:
    HOST = conf["SNMP_HOST"]
    NAME = conf.get("SNMP_NAME", "switch")                  # the switch label of every metric of this switch
    PORTS = range(1, int(conf.get("SNMP_PORTS", "24")) + 1)  # how many ports to poll (including uplinks)
    COMMUNITY = conf.get("SNMP_COMMUNITY", "")
    poll()

text = ("# TYPE homelab_switch_port_bytes_total counter\n# TYPE homelab_switch_port_errors_total counter\n"
        + "\n".join(lines) + "\n")
if "--stdout" in sys.argv:
    print(text)
else:
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(OUT), suffix=".tmp")
    with os.fdopen(fd, "w") as f:
        f.write(text)
    os.chmod(tmp, 0o644)
    os.replace(tmp, OUT)
