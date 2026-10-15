#!/usr/bin/env python3
"""hw-textfile.py — hardware metrics for the node_exporter textfile collector (server + disk shelf; names — /etc/default/hw-textfile).

Source: deploy/exporters/hw-textfile/hw-textfile.py -> /usr/local/bin/hw-textfile.py on the host,
run by hw-textfile.timer (every minute), writes /var/lib/node_exporter/textfile/homelab_hw.prom.

What it exports (prefix homelab_):
  enclosure_bay{enclosure,bay,device,smart_device}  1 = disk installed, 0 = empty
      smart_device — the same name as the device label of smartctl_exporter (join with SMART/disk_role)
  enclosure_bay_ok{enclosure,bay}                   1 = SES status OK (occupied bays only)
  enclosure_psu_ok{enclosure,psu}                   shelf: power supplies
  enclosure_fan_ok / enclosure_fan_rpm{enclosure,fan}
  enclosure_temp_celsius{enclosure,sensor}
  enclosure_iomodule_ok{enclosure,module,hba_port}  module = A/B (two SAS paths to the shelf); hba_port — the HBA port it is seen through
  sas_host_phy_gbit{host,phy,port}                  link speed of every HBA phy (0 = no link); port — by HW_HBA_PORTS
  sas_expander_info{expander,vendor,product,rev}    expanders the HBA sees (2 = both cables)
  idrac_lan_reachable{ip,nic_mode}                  1 = the BMC answers ping from the host
"""
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

OUT = "/var/lib/node_exporter/textfile/homelab_hw.prom"

# Site settings — /etc/default/hw-textfile (KEY=value):
#   HW_SHELF_MODEL   a substring of the disk shelf model in /sys/class/enclosure/*/device/model;
#                    if not set, any enclosure with 12 or more bays counts as a shelf
#   HW_SHELF_LABEL   value of the enclosure label for the shelf   (default shelf)
#   HW_SERVER_LABEL  value of the enclosure label for the server backplane (default server)
#   HW_SHELVES       several shelves of DIFFERENT models on one server: "MODEL=label,MODEL=label"
#                    (replaces HW_SHELF_MODEL/HW_SHELF_LABEL; two shelves of the same model cannot be told apart)
#   HW_HBA_PORTS     names of the external SAS HBA ports by phy group 0-3, 4-7 … (default "A B"). If on the chassis
#                    the port with phys 0-3 is labelled differently than the diagram assumes — swap them: "B A"
# The same values go into the CMD site.json: rack[].metrics.enclosure.
CONF = {}
if os.path.exists("/etc/default/hw-textfile"):
    for _ln in open("/etc/default/hw-textfile"):
        if "=" in _ln and not _ln.lstrip().startswith("#"):
            _k, _v = _ln.strip().split("=", 1)
            CONF[_k] = _v.strip().strip('"')
SHELF_MODEL = CONF.get("HW_SHELF_MODEL", "")
SHELF = CONF.get("HW_SHELF_LABEL", "shelf")
SERVER = CONF.get("HW_SERVER_LABEL", "server")
HBA_PORTS = CONF.get("HW_HBA_PORTS", "A B").split()


def hba_port(phy):
    """name of the external HBA port by phy number (4 phys per port)"""
    i = int(phy) // 4
    return HBA_PORTS[i] if i < len(HBA_PORTS) else str(i)


def enc_hba_port(enc):
    """which HBA port the enclosure is seen through: the wide port in the device path → its phys → port name"""
    m = re.search(r"/(port-\d+:\d+)/", os.path.realpath(enc + "/device"))
    if not m:
        return ""
    phys = [re.search(r"phy-\d+:(\d+)$", x) for x in glob.glob(f"/sys/class/sas_port/{m.group(1)}/device/phy-*")]
    nums = sorted(int(x.group(1)) for x in phys if x)
    return hba_port(nums[0]) if nums else ""


SHELVES = [x.split("=", 1) for x in CONF.get("HW_SHELVES", "").split(",") if "=" in x]


def shelf_label(enc):
    """shelf label for enclosure enc, or None if it is not a shelf"""
    model = read(enc + "/device/model")
    for m, lab in SHELVES:
        if m.strip() and m.strip() in model:
            return lab.strip()
    if SHELVES:
        return None
    if SHELF_MODEL:
        return SHELF if SHELF_MODEL in model else None
    return SHELF if len([c for c in glob.glob(enc + "/*/") if os.path.exists(c + "status")]) >= 12 else None


def is_shelf_enc(enc):
    return shelf_label(enc) is not None
lines = []


def emit(name, labels, value):
    lab = ",".join(f'{k}="{str(v).replace(chr(92), "").replace(chr(34), "")}"' for k, v in labels.items())
    lines.append(f"homelab_{name}{{{lab}}} {value}")


def read(path, default=""):
    try:
        return open(path).read().strip()
    except OSError:
        return default


def alive(enc):
    """The enclosure is reachable. After a cable is unplugged the kernel may leave an entry in /sys/class/enclosure without scsi_generic;
    reading its status files crashes the process with a kernel error (NULL in ses_get_status), so such entries are left alone."""
    return bool(glob.glob(enc + "/device/scsi_generic/sg*"))


def enclosures():
    return [e for e in sorted(glob.glob("/sys/class/enclosure/*")) if alive(e)]


def megacli(*args):
    exe = next((x for x in ("MegaCli", "MegaCli64", "megacli") if shutil.which(x)), None)
    if not exe:
        return None
    try:
        return subprocess.run([exe, *args, "-aALL", "-NoLog"], capture_output=True, text=True, timeout=30).stdout
    except Exception:  # noqa: BLE001
        return None


def raid_info():
    """LSI/PERC RAID controller through MegaCli: bays, disk and volume state, rebuild progress. None — the tool is missing."""
    pd = megacli("-PDList")
    if pd is None or "Slot Number" not in pd:
        return None
    disks, cur = {}, None
    for ln in pd.splitlines():
        k, _, v = ln.partition(":")
        k, v = k.strip(), v.strip()
        if k == "Enclosure Device ID":
            cur = {"enc": v}
        elif cur is not None and k == "Slot Number":
            cur["slot"] = int(v)
            disks[cur["slot"]] = cur
        elif cur is not None and k == "Firmware state":
            cur["state"] = v.split(",")[0].strip().lower()
        elif cur is not None and k == "Inquiry Data":
            cur["model"] = " ".join(v.split()[1:-1]) or v
    for d in disks.values():
        if d.get("state") == "rebuild":
            out = megacli("-PDRbld", "-ShowProg", "-PhysDrv", f"[{d['enc']}:{d['slot']}]") or ""
            m = re.search(r"Completed (\d+)%", out)
            d["rebuild"] = int(m.group(1)) if m else 0
    slots = 0
    m = re.search(r"Number of Slots\s*:\s*(\d+)", megacli("-EncInfo") or "")
    if m:
        slots = int(m.group(1))
    vds, vd = [], None
    for ln in (megacli("-LDInfo", "-Lall") or "").splitlines():
        k, _, v = ln.partition(":")
        k, v = k.strip(), v.strip()
        if k == "Virtual Drive":
            vd = {"vd": v.split()[0]}
            vds.append(vd)
        elif vd is not None and k == "RAID Level":
            m = re.search(r"Primary-(\d+)", v)
            vd["level"] = m.group(1) if m else "?"
        elif vd is not None and k == "State":
            vd["state"] = v.lower()
    return {"disks": disks, "slots": max(slots, max(disks) + 1 if disks else 0), "vds": vds}


def by_id_names():
    """sdX -> the name smartctl_exporter uses (basename of /dev/disk/by-id/wwn-… or ata-…), wwn preferred."""
    m = {}
    for link in sorted(glob.glob("/dev/disk/by-id/*")):
        base = os.path.basename(link)
        if "-part" in base or not (base.startswith("wwn-") or base.startswith("ata-")):
            continue
        dev = os.path.basename(os.path.realpath(link))
        if dev not in m or (base.startswith("wwn-") and not m[dev].startswith("wwn-")):
            m[dev] = base
    return m


def ses(sg, page):
    try:
        return subprocess.run(["sg_ses", "-p", page, sg], capture_output=True, text=True, timeout=20).stdout
    except Exception:  # noqa: BLE001
        return ""


def parse_elements(text):
    """sg_ses page 2/7 -> {element_type: [lines of the element block]}. A block = the "Element N descriptor…" line + what
    follows it until the next header. "Overall descriptor" (the per-type summary) is skipped."""
    out, typ, cur = {}, None, None
    for ln in text.splitlines():
        m = re.search(r"Element type: ([^,\[]+)", ln)
        if m:
            typ, cur = m.group(1).strip(), None
            out.setdefault(typ, [])
        elif typ is None:
            continue
        elif "Overall descriptor" in ln:
            cur = None
        elif re.search(r"Element \d+ descriptor", ln):
            cur = [ln]
            out[typ].append(cur)
        elif cur is not None:
            cur.append(ln)
    return out


def joined(b):
    return " ".join(b)


names = by_id_names()

# ── Server bays behind the RAID controller: straight from the controller (the backplane enclosure is not always visible in sysfs) ──
RAID = raid_info()
if RAID:
    for bay in range(RAID["slots"]):
        d = RAID["disks"].get(bay)
        emit("enclosure_bay", {"enclosure": SERVER, "bay": bay, "device": "sda" if d else "",
                               "smart_device": f"bus_2_sat+megaraid_{bay}" if d else ""}, 1 if d else 0)
        if d:
            st = d.get("state", "unknown")
            emit("enclosure_bay_ok", {"enclosure": SERVER, "bay": bay}, 1 if st in ("online", "rebuild", "hotspare") else 0)
            emit("raid_pd_state", {"enclosure": SERVER, "bay": bay, "state": st, "model": d.get("model", "")}, 1)
            if "rebuild" in d:
                emit("raid_rebuild_percent", {"enclosure": SERVER, "bay": bay}, d["rebuild"])
    for v in RAID["vds"]:
        emit("raid_vd_state", {"enclosure": SERVER, "vd": v["vd"], "level": v.get("level", "?"), "state": v.get("state", "unknown")}, 1)

# ── Bays: sysfs enclosure (slot -> block device) ──
for enc in enclosures():
    model = read(enc + "/device/model")
    is_shelf = is_shelf_enc(enc)
    if RAID and not is_shelf:
        continue  # server bays were already taken from the controller
    label = shelf_label(enc) if is_shelf else SERVER
    slots = {}
    for comp in glob.glob(enc + "/*/"):
        name = os.path.basename(comp.rstrip("/"))
        if not os.path.exists(comp + "status") or name in ("device", "power", "subsystem"):
            continue
        m = re.search(r"DriveBay(\d+)", name)
        bay = int(m.group(1)) if m else (int(name) if name.isdigit() else None)
        if bay is None:
            continue
        blk = os.listdir(comp + "device/block") if os.path.isdir(comp + "device/block") else []
        st = read(comp + "status")
        slots[bay] = (blk[0] if blk else "", st)
    if is_shelf:
        # a shelf has two SES devices (two I/O modules); disks are linked to only one of them — take the one that has them
        if not any(d for d, _ in slots.values()):
            continue
        for bay, (dev, st) in sorted(slots.items()):
            emit("enclosure_bay", {"enclosure": label, "bay": bay, "device": dev, "smart_device": names.get(dev, "")},
                 1 if st != "not installed" else 0)
            if st != "not installed":
                emit("enclosure_bay_ok", {"enclosure": label, "bay": bay}, 1 if st == "OK" else 0)
    else:
        # server backplane behind a RAID controller: no block devices (RAID), SSDs are queried as megaraid,N — N = bay number
        for bay, (_dev, st) in sorted(slots.items()):
            installed = st != "not installed"
            emit("enclosure_bay", {"enclosure": label, "bay": bay, "device": "sda" if installed else "",
                                   "smart_device": f"bus_2_sat+megaraid_{bay}" if installed else ""}, 1 if installed else 0)
            if installed:
                emit("enclosure_bay_ok", {"enclosure": label, "bay": bay}, 1 if st == "OK" else 0)

# ── Shelf SES: PSUs, fans, temperatures, I/O modules ──
# The module letter is pinned to the SAS address of the path when first seen and kept in a state file:
# otherwise, after one cable is unplugged, the remaining module would always be called "A".
STATE_FILE = "/var/lib/hw-textfile/modules.json"
try:
    MODULES = json.load(open(STATE_FILE))
except Exception:  # noqa: BLE001
    MODULES = {}
_modules_before = json.dumps(MODULES, sort_keys=True)

shelf_sgs = []
for enc in enclosures():
    if is_shelf_enc(enc):
        sg = glob.glob(enc + "/device/scsi_generic/sg*")
        label = shelf_label(enc)
        addr = read(enc + "/device/sas_address") or os.path.basename(enc)
        known = MODULES.setdefault(label, {})
        if addr not in known:
            known[addr] = next(x for x in "ABCDEFGH" if x not in known.values())
        shelf_sgs.append((label, "/dev/" + os.path.basename(sg[0]), known[addr], enc_hba_port(enc)))
if json.dumps(MODULES, sort_keys=True) != _modules_before:
    try:
        os.makedirs(os.path.dirname(STATE_FILE), exist_ok=True)
        json.dump(MODULES, open(STATE_FILE, "w"))
    except OSError:
        pass

_seen = {}
for SHELF_L, sg, module, via in sorted(shelf_sgs, key=lambda x: (x[0], x[2])):
    i = _seen.get(SHELF_L, 0)          # path number to THIS shelf in order: shared sensors are taken from the first
    _seen[SHELF_L] = i + 1
    st = parse_elements(ses(sg, "0x2"))
    ctl = st.get("Enclosure services controller electronics", [])
    ok = bool(ctl) and "status: OK" in joined(ctl[0])
    emit("enclosure_iomodule_ok", {"enclosure": SHELF_L, "module": module, "sg": os.path.basename(sg), "hba_port": via}, 1 if ok else 0)
    if i > 0:
        continue  # PSUs/fans/temperatures are the same on both paths — take them from the first
    desc = parse_elements(ses(sg, "0x7"))

    def nm(typ, k, default):
        try:
            return json.loads(re.search(r"\{.*\}", desc[typ][k][0]).group(0)).get("Name", default)
        except Exception:  # noqa: BLE001
            return default

    for k, b in enumerate(st.get("Power supply", [])):
        emit("enclosure_psu_ok", {"enclosure": SHELF_L, "psu": k + 1}, 1 if "status: OK" in joined(b) else 0)
    for k, b in enumerate(st.get("Cooling", [])):
        emit("enclosure_fan_ok", {"enclosure": SHELF_L, "fan": k + 1}, 1 if "status: OK" in joined(b) else 0)
        m = re.search(r"Actual speed=(\d+) rpm", joined(b))
        if m:
            emit("enclosure_fan_rpm", {"enclosure": SHELF_L, "fan": k + 1}, m.group(1))
    for k, b in enumerate(st.get("Temperature sensor", [])):
        m = re.search(r"Temperature=(-?\d+) C", joined(b))
        if m:
            emit("enclosure_temp_celsius", {"enclosure": SHELF_L, "sensor": nm("Temperature sensor", k, f"sensor{k}")}, m.group(1))

# ── SAS: HBA phys and expanders ──
for phy in sorted(glob.glob("/sys/class/sas_phy/phy-*"), key=lambda p: [int(x) for x in re.findall(r"\d+", os.path.basename(p))]):
    base = os.path.basename(phy)
    if base.count(":") != 1:  # phys of the HBA itself only (phy-3:N), not of expanders
        continue
    rate = read(phy + "/negotiated_linkrate")
    m = re.match(r"([\d.]+) Gbit", rate)
    host, n = base[4:].split(":")
    emit("sas_host_phy_gbit", {"host": host, "phy": n, "port": hba_port(n)}, m.group(1) if m else 0)
for ex in sorted(glob.glob("/sys/class/sas_expander/*")):
    emit("sas_expander_info", {"expander": os.path.basename(ex), "vendor": read(ex + "/vendor_id"),
                               "product": read(ex + "/product_id"), "rev": read(ex + "/product_rev")}, 1)

# ── BMC: its configured IP and whether it answers on the network (dedicated mode: the port may be unplugged) ──
try:
    lan = subprocess.run(["ipmitool", "lan", "print", "1"], capture_output=True, text=True, timeout=15).stdout
    m = re.search(r"^IP Address\s+:\s*(\S+)", lan, re.M)
    mode = subprocess.run(["ipmitool", "delloem", "lan", "get"], capture_output=True, text=True, timeout=15).stdout.strip().split("\n")[0]
    if m:
        ok = subprocess.run(["ping", "-c", "1", "-W", "1", m.group(1)], capture_output=True, timeout=5).returncode == 0
        emit("idrac_lan_reachable", {"ip": m.group(1), "nic_mode": mode or "unknown"}, 1 if ok else 0)
except Exception:  # noqa: BLE001
    pass

if "--stdout" in sys.argv:
    print("\n".join(lines))
else:
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(OUT), suffix=".tmp")
    with os.fdopen(fd, "w") as f:
        f.write("\n".join(lines) + "\n")
    os.chmod(tmp, 0o644)
    os.replace(tmp, OUT)
