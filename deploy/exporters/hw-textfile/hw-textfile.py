#!/usr/bin/env python3
"""hw-textfile.py — «железные» метрики для node_exporter textfile collector (сервер + дисковая полка; имена — /etc/default/hw-textfile).

Источник: command-center/deploy/exporters/hw-textfile/hw-textfile.py -> /usr/local/bin/hw-textfile.py на хосте,
запуск hw-textfile.timer (раз в минуту), пишет /var/lib/node_exporter/textfile/homelab_hw.prom.

Что отдаёт (префикс homelab_):
  enclosure_bay{enclosure,bay,device,smart_device}  1 = диск установлен, 0 = пусто
      smart_device — то же имя, что метка device у smartctl_exporter (join со SMART/disk_role)
  enclosure_bay_ok{enclosure,bay}                   1 = SES status OK (только занятые отсеки)
  enclosure_psu_ok{enclosure,psu}                   полка: блоки питания
  enclosure_fan_ok / enclosure_fan_rpm{enclosure,fan}
  enclosure_temp_celsius{enclosure,sensor}
  enclosure_iomodule_ok{enclosure,module,hba_port}  module = A/B (два SAS-пути до полки); hba_port — через какой порт HBA он виден
  sas_host_phy_gbit{host,phy,port}                  скорость линка каждого phy HBA (0 = нет линка); port — по HW_HBA_PORTS
  sas_expander_info{expander,vendor,product,rev}    экспандеры, которые видит HBA (2 = оба кабеля)
  idrac_lan_reachable{ip,nic_mode}                  1 = iDRAC отвечает на ping с хоста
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

# Настройки площадки — /etc/default/hw-textfile (KEY=value):
#   HW_SHELF_MODEL   подстрока модели дисковой полки в /sys/class/enclosure/*/device/model (например полка);
#                    если не задана — полкой считается корпус с 12 и более отсеками
#   HW_SHELF_LABEL   значение метки enclosure для полки   (по умолчанию shelf)
#   HW_SERVER_LABEL  значение метки enclosure для бэкплейна сервера (по умолчанию server)
#   HW_SHELVES       несколько полок РАЗНЫХ моделей на одном сервере: "МОДЕЛЬ=метка,МОДЕЛЬ=метка"
#                    (заменяет HW_SHELF_MODEL/HW_SHELF_LABEL; две полки одной модели различить нельзя)
#   HW_HBA_PORTS     имена внешних портов SAS HBA по группам phy 0-3, 4-7 … (по умолчанию "A B"). Если на корпусе
#                    порт с phy 0-3 подписан иначе, чем считает схема, — поменять местами: "B A"
# Те же значения указываются в site.json CMD: rack[].metrics.enclosure.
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
    """имя внешнего порта HBA по номеру phy (4 phy на порт)"""
    i = int(phy) // 4
    return HBA_PORTS[i] if i < len(HBA_PORTS) else str(i)


def enc_hba_port(enc):
    """через какой порт HBA виден корпус: wide-порт в пути устройства → его phy → имя порта"""
    m = re.search(r"/(port-\d+:\d+)/", os.path.realpath(enc + "/device"))
    if not m:
        return ""
    phys = [re.search(r"phy-\d+:(\d+)$", x) for x in glob.glob(f"/sys/class/sas_port/{m.group(1)}/device/phy-*")]
    nums = sorted(int(x.group(1)) for x in phys if x)
    return hba_port(nums[0]) if nums else ""


SHELVES = [x.split("=", 1) for x in CONF.get("HW_SHELVES", "").split(",") if "=" in x]


def shelf_label(enc):
    """метка полки для корпуса enc или None, если это не полка"""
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
    """Корпус на связи. После отключения кабеля ядро может оставить запись в /sys/class/enclosure без scsi_generic;
    чтение её файлов состояния роняет процесс ошибкой ядра (NULL в ses_get_status), поэтому такие записи не трогаем."""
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
    """RAID-контроллер LSI/PERC через MegaCli: отсеки, состояние дисков и томов, ход перестроения. None — утилиты нет."""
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
    """sdX -> имя как у smartctl_exporter (basename /dev/disk/by-id/wwn-… или ata-…), wwn предпочтительнее."""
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
    """sg_ses page 2/7 -> {element_type: [строки блока элемента]}. Блок = строка "Element N descriptor…" + то, что
    под ней до следующего заголовка. "Overall descriptor" (сводка по типу) пропускается."""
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

# ── Отсеки сервера за RAID-контроллером: прямо с контроллера (корпус бэкплейна в sysfs виден не всегда) ──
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

# ── Отсеки: sysfs enclosure (slot -> block device) ──
for enc in enclosures():
    model = read(enc + "/device/model")
    is_shelf = is_shelf_enc(enc)
    if RAID and not is_shelf:
        continue  # отсеки сервера уже взяты с контроллера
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
        # у полки два SES-устройства (два I/O-модуля); диски привязаны только к одному — берём то, где они есть
        if not any(d for d, _ in slots.values()):
            continue
        for bay, (dev, st) in sorted(slots.items()):
            emit("enclosure_bay", {"enclosure": label, "bay": bay, "device": dev, "smart_device": names.get(dev, "")},
                 1 if st != "not installed" else 0)
            if st != "not installed":
                emit("enclosure_bay_ok", {"enclosure": label, "bay": bay}, 1 if st == "OK" else 0)
    else:
        # бэкплейн сервер за PERC 6/i: блочных устройств нет (RAID), SSD опрашиваются как megaraid,N — N = номер отсека
        for bay, (_dev, st) in sorted(slots.items()):
            installed = st != "not installed"
            emit("enclosure_bay", {"enclosure": label, "bay": bay, "device": "sda" if installed else "",
                                   "smart_device": f"bus_2_sat+megaraid_{bay}" if installed else ""}, 1 if installed else 0)
            if installed:
                emit("enclosure_bay_ok", {"enclosure": label, "bay": bay}, 1 if st == "OK" else 0)

# ── SES полки: БП, вентиляторы, температуры, I/O-модули ──
# Буква модуля закрепляется за SAS-адресом пути при первой встрече и хранится в файле состояния:
# иначе после отключения одного кабеля оставшийся модуль всегда назывался бы «A».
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
    i = _seen.get(SHELF_L, 0)          # номер пути до ЭТОЙ полки по порядку: общие датчики берём с первого
    _seen[SHELF_L] = i + 1
    st = parse_elements(ses(sg, "0x2"))
    ctl = st.get("Enclosure services controller electronics", [])
    ok = bool(ctl) and "status: OK" in joined(ctl[0])
    emit("enclosure_iomodule_ok", {"enclosure": SHELF_L, "module": module, "sg": os.path.basename(sg), "hba_port": via}, 1 if ok else 0)
    if i > 0:
        continue  # БП/вентиляторы/температуры одинаковы с обоих путей — берём с первого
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

# ── SAS: phy HBA и экспандеры ──
for phy in sorted(glob.glob("/sys/class/sas_phy/phy-*"), key=lambda p: [int(x) for x in re.findall(r"\d+", os.path.basename(p))]):
    base = os.path.basename(phy)
    if base.count(":") != 1:  # только phy самого HBA (phy-3:N), не экспандеров
        continue
    rate = read(phy + "/negotiated_linkrate")
    m = re.match(r"([\d.]+) Gbit", rate)
    host, n = base[4:].split(":")
    emit("sas_host_phy_gbit", {"host": host, "phy": n, "port": hba_port(n)}, m.group(1) if m else 0)
for ex in sorted(glob.glob("/sys/class/sas_expander/*")):
    emit("sas_expander_info", {"expander": os.path.basename(ex), "vendor": read(ex + "/vendor_id"),
                               "product": read(ex + "/product_id"), "rev": read(ex + "/product_rev")}, 1)

# ── iDRAC: настроенный IP BMC и отвечает ли он в сети (режим dedicated: порт может быть не подключён) ──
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
