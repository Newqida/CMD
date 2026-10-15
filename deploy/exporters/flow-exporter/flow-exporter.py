#!/usr/bin/env python3
"""flow-exporter.py — "who → whom → which port" through the gateway (conntrack) for Prometheus.

Source: deploy/exporters/flow-exporter/flow-exporter.py -> /usr/local/bin/flow-exporter.py on the gateway,
service flow-exporter.service. Every 15 s it reads `conntrack -L -o extended`, computes the byte increment of every
connection (needs net.netfilter.nf_conntrack_acct=1) and folds them into flows (src, dst, dport, proto).
Writes a textfile for node_exporter: /var/lib/node_exporter/textfile/homelab_flows.prom

  homelab_flow_bytes_total{src,dst,dport,proto,dir}   dir="out": src→dst, dir="in": reply dst→src
  homelab_flow_connections{src,dst,dport,proto}       current number of connections
  homelab_flow_exporter_up / _conntrack_entries / _flows

To keep Prometheus small:
  * external addresses (not RFC1918) are folded into "internet" — who exactly is visible in Loki (gw_nginx);
  * destination ports ≥ 32768 without a known service → "high" (ephemeral);
  * at most MAX_FLOWS flows are kept, flows idle for longer than IDLE_SEC are forgotten.
Only traffic THROUGH the gateway is visible (between networks, to the internet, to the gateway itself). Traffic inside one VLAN is not.
"""
import ipaddress
import os
import re
import subprocess
import tempfile
import time

OUT = "/var/lib/node_exporter/textfile/homelab_flows.prom"
INTERVAL = 15
MAX_FLOWS = 400
IDLE_SEC = 3600
PRIVATE = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16")]
KV = re.compile(r"(\w+)=(\S+)")


def endpoint(ip):
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return "other"
    if a.version == 6:
        return "internet" if a.is_global else "other"
    if a.is_multicast or ip.endswith(".255") or ip == "255.255.255.255":
        return "broadcast"
    return ip if any(a in n for n in PRIVATE) else "internet"


def port_label(p):
    try:
        n = int(p)
    except (TypeError, ValueError):
        return "-"
    return str(n) if n < 32768 else "high"


def read_conntrack():
    """-> {conn_key: (flow_key, bytes_out, bytes_in)}"""
    out = subprocess.run(["conntrack", "-L", "-o", "extended"], capture_output=True, text=True, timeout=20).stdout
    conns = {}
    for line in out.splitlines():
        parts = line.split()
        if len(parts) < 6 or parts[0] != "ipv4":
            continue
        proto = parts[2]
        if proto not in ("tcp", "udp", "icmp"):
            continue
        kv = KV.findall(line)
        # the first src/dst/sport/dport/bytes group is the original direction, the second one is the reply
        src = dst = sport = dport = None
        b = []
        for k, v in kv:
            if k == "src" and src is None:
                src = v
            elif k == "dst" and dst is None:
                dst = v
            elif k == "sport" and sport is None:
                sport = v
            elif k == "dport" and dport is None:
                dport = v
            elif k == "bytes":
                b.append(int(v))
        if src is None or dst is None:
            continue
        s, d = endpoint(src), endpoint(dst)
        if "broadcast" in (s, d) or "other" in (s, d):
            continue
        flow = (s, d, port_label(dport) if proto != "icmp" else "-", proto)
        conns[(proto, src, dst, sport, dport)] = (flow, b[0] if b else 0, b[1] if len(b) > 1 else 0)
    return conns


def write(flows, counts, entries, ok):
    lines = [
        "# HELP homelab_flow_bytes_total Bytes through the gateway per flow (dir=out src->dst, dir=in reply)",
        "# TYPE homelab_flow_bytes_total counter",
    ]
    for (s, d, p, pr), st in flows.items():
        lab = f'src="{s}",dst="{d}",dport="{p}",proto="{pr}"'
        lines.append(f'homelab_flow_bytes_total{{{lab},dir="out"}} {st["out"]}')
        lines.append(f'homelab_flow_bytes_total{{{lab},dir="in"}} {st["in"]}')
    lines += ["# TYPE homelab_flow_connections gauge"]
    for (s, d, p, pr), n in counts.items():
        lines.append(f'homelab_flow_connections{{src="{s}",dst="{d}",dport="{p}",proto="{pr}"}} {n}')
    lines += [f"homelab_flow_exporter_up {1 if ok else 0}", f"homelab_flow_conntrack_entries {entries}", f"homelab_flow_flows {len(flows)}"]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(OUT), suffix=".tmp")
    with os.fdopen(fd, "w") as f:
        f.write("\n".join(lines) + "\n")
    os.chmod(tmp, 0o644)
    os.replace(tmp, OUT)


def main():
    prev = None           # connections of the previous pass
    flows = {}            # flow_key -> {"out": int, "in": int, "seen": ts}
    while True:
        t0 = time.time()
        ok = True
        counts = {}
        try:
            cur = read_conntrack()
            for key, (flow, bo, bi) in cur.items():
                counts[flow] = counts.get(flow, 0) + 1
                if prev is None:
                    continue  # first pass: only remember, so what accumulated before the start is not counted
                pf = prev.get(key)
                d_out = bo - pf[1] if pf and bo >= pf[1] else bo
                d_in = bi - pf[2] if pf and bi >= pf[2] else bi
                st = flows.setdefault(flow, {"out": 0, "in": 0, "seen": t0})
                if d_out or d_in:
                    st["out"] += d_out
                    st["in"] += d_in
                    st["seen"] = t0
            prev = cur
            # forget idle flows; on overflow — the oldest ones
            for k in [k for k, v in flows.items() if t0 - v["seen"] > IDLE_SEC and k not in counts]:
                del flows[k]
            if len(flows) > MAX_FLOWS:
                for k, _ in sorted(flows.items(), key=lambda kv: kv[1]["seen"])[: len(flows) - MAX_FLOWS]:
                    del flows[k]
            entries = len(cur)
        except Exception:  # noqa: BLE001
            ok, entries = False, 0
        try:
            write(flows, counts, entries, ok)
        except OSError:
            pass
        time.sleep(max(1.0, INTERVAL - (time.time() - t0)))


if __name__ == "__main__":
    main()
