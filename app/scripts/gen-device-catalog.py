#!/usr/bin/env python3
"""Device template catalog (src/devices/catalog/<vendor>/<id>.json) + its index (src/devices/catalog/index.ts).

The models below are described in short form and expanded into the template JSON the app reads (lib/devices.ts).
Port counts, bay layouts and units come from the makers' datasheets; where sources disagree the `source` field says so.
Run after editing: python3 scripts/gen-device-catalog.py   (rewrites the catalog folder; site templates in
data/templates are not touched).
"""
import json, os, re, shutil

ROOT = os.path.join(os.path.dirname(__file__), '..', 'src', 'devices', 'catalog')
SRC = 'maker datasheet'


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def bays(count, cols, rows, orientation='vertical', first=0):
    return {'count': count, 'cols': cols, 'rows': rows, 'first': first, 'orientation': orientation}


def server(vendor, model, units, b, nics=4, prefix='Gb', psus=2, slots=(1, 2, 3), bmc=('iDRAC', 'iDRAC'), lcd=False, usb=2, vga=True, chip='1 GbE', note=SRC, match=None, psu_place=None):
    # psu_place: None — side by side on the right; 'sides' — one at each end (Dell 15G/16G, R940); 'stack' — stacked on the right (2U R5x0/R840)
    return {'kind': 'server', 'vendor': vendor, 'model': model, 'units': units, 'source': note, 'match': match or re.escape(model),
            'front': {'usb': usb, 'vga': vga, 'lcd': lcd, 'optical': None, 'bays': b, 'fanModules': 0},
            'back': {'slots': list(slots), 'bmc': {'label': bmc[0], 'name': bmc[1]}, 'serial': True, 'vga': True, 'usb': 2,
                     'nics': {'count': nics, 'prefix': prefix, 'chip': chip}, 'psus': {'count': psus, 'spec': 'hot-plug', **({'place': psu_place} if psu_place else {})}}}


def tower(vendor, model, b, nics=2, psus=1, slots=4, bmc=None, optical=True, usb=2, units=0, note=SRC):
    return {'kind': 'tower', 'vendor': vendor, 'model': model, 'units': units, 'source': note, 'match': re.escape(model),
            'front': {'bays': b, 'optical': optical, 'usb': usb},
            'back': {'nics': {'count': nics, 'prefix': 'NIC'}, 'psus': {'count': psus}, 'slots': slots, **({'bmc': bmc} if bmc else {})}}


def shelf(vendor, model, units, b, modules=('A', 'B'), ports=2, psus=2, fans=2, note=SRC, stacked=False):
    # stacked — I/O modules one above the other in the middle, supplies stacked on the right (HPE D3600/D3700)
    return {'kind': 'shelf', 'vendor': vendor, 'model': model, 'units': units, 'source': note, 'match': re.escape(model),
            'front': {'bays': b}, 'back': {'fans': fans, 'psus': psus, 'ioModules': list(modules), 'portsPerModule': ports, **({'stacked': True} if stacked else {})}}


def blade(vendor, model, units, slots, cols, rows, psus, fans, io, managers, note=SRC):
    return {'kind': 'blade', 'vendor': vendor, 'model': model, 'units': units, 'source': note, 'match': re.escape(model),
            'front': {'slots': {'count': slots, 'cols': cols, 'rows': rows}, 'psus': psus},
            'back': {'fans': fans, 'ioBays': io, 'managers': managers}}


def switch(vendor, model, copper, sfp=0, block=12, label='1 GbE', rows=2, uplink_label='SFP', poe=False, console=None, desktop=False, units=1, combo=False, note=SRC):
    """copper ports first, then SFP cages; combo=True: the last SFP ports share numbers with the last copper ones"""
    total = copper if combo else copper + sfp
    sfp_ports = list(range(total - sfp + 1, total + 1)) if sfp else []
    t = {'kind': 'switch', 'vendor': vendor, 'model': model, 'units': units, 'source': note, 'match': re.escape(model),
         'ports': {'count': copper if not combo else copper - sfp, 'block': block, 'label': label, 'rows': rows},
         'uplinks': {'ports': sfp_ports, 'label': uplink_label}, 'sfp': sfp_ports}
    if poe: t['poe'] = list(range(1, (poe if isinstance(poe, int) and poe is not True else copper) + 1))
    if console: t['console'] = console
    if desktop: t['desktop'] = True
    return t


def router(vendor, model, ports, wan, wan_label='WAN', sfp=0, label='1 GbE', desktop=True, units=1, note=SRC, rows=1, block=None):
    t = switch(vendor, model, ports, sfp, block=block or ports, label=label, rows=rows, desktop=desktop, units=units, note=note)
    t['kind'] = 'router'
    t['wan'] = wan
    t['wanLabel'] = wan_label
    return t



def patch(model, ports, units=1, fiber=False, width=None):
    """a patch panel: every port has a front and a back; fiber=True — LC couplers instead of RJ-45"""
    t = {'kind': 'patch', 'vendor': 'Generic', 'model': model, 'units': units, 'source': 'generic layout',
         'ports': {'count': 0 if fiber else ports, 'block': 6, 'label': 'LC' if fiber else 'RJ45', 'rows': 1},
         'uplinks': {'ports': [], 'label': ''}, 'sfp': list(range(1, ports + 1)) if fiber else []}
    if width: t['width'] = width
    return t


CATALOG = [
    # ── Dell PowerEdge rack ─────────────────────────────────────────────
    server('Dell', 'PowerEdge R620', 1, bays(8, 4, 2, 'horizontal'), lcd=True, slots=(1, 2, 3)),
    server('Dell', 'PowerEdge R640', 1, bays(10, 5, 2, 'horizontal'), lcd=False, slots=(1, 2, 3), chip='1/10 GbE'),
    server('Dell', 'PowerEdge R330', 1, bays(4, 4, 1, 'horizontal'), nics=2, psus=2, slots=(1, 2)),
    server('Dell', 'PowerEdge R430', 1, bays(4, 4, 1, 'horizontal'), slots=(1, 2)),
    server('Dell', 'PowerEdge R710', 2, bays(6, 3, 2, 'horizontal'), lcd=True, slots=(1, 2, 3, 4)),
    server('Dell', 'PowerEdge R720', 2, bays(8, 4, 2, 'horizontal'), lcd=True, slots=(1, 2, 3, 4, 5, 6, 7)),
    server('Dell', 'PowerEdge R720xd', 2, bays(12, 4, 3, 'horizontal'), lcd=True, slots=(1, 2, 3, 4, 5, 6)),
    server('Dell', 'PowerEdge R730', 2, bays(8, 4, 2, 'horizontal'), lcd=True, slots=(1, 2, 3, 4, 5, 6, 7)),
    server('Dell', 'PowerEdge R730xd', 2, bays(12, 4, 3, 'horizontal'), lcd=True, slots=(1, 2, 3, 4, 5, 6)),
    server('Dell', 'PowerEdge R740', 2, bays(8, 4, 2, 'horizontal'), slots=(1, 2, 3, 4, 5, 6, 7, 8)),
    server('Dell', 'PowerEdge R740xd', 2, bays(12, 4, 3, 'horizontal'), slots=(1, 2, 3, 4, 5, 6)),
    server('Dell', 'PowerEdge R530', 2, bays(8, 4, 2, 'horizontal'), psu_place='stack', nics=4, slots=(1, 2, 3, 4, 5)),
    # Dell tower
    tower('Dell', 'PowerEdge T140', bays(4, 1, 4, 'horizontal'), nics=2, slots=4, bmc='iDRAC9', note=SRC + '; drives are inside, cabled'),
    tower('Dell', 'PowerEdge T330', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=4, bmc='iDRAC8'),
    tower('Dell', 'PowerEdge T430', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=6, bmc='iDRAC8', units=5),
    tower('Dell', 'PowerEdge T630', bays(18, 3, 6, 'horizontal'), nics=4, psus=2, slots=8, bmc='iDRAC8', units=5),
    tower('Dell', 'PowerEdge T320', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=5, bmc='iDRAC7', units=5),
    # Dell blade + storage
    blade('Dell', 'PowerEdge M1000e', 10, 16, 8, 2, 6, 9, 6, 2),
    shelf('Dell', 'PowerVault MD1200', 2, bays(12, 4, 3, 'horizontal'), modules=('EMM 0', 'EMM 1'), ports=2),
    shelf('Dell', 'PowerVault MD1220', 2, bays(24, 24, 1), modules=('EMM 0', 'EMM 1'), ports=2),
    shelf('Dell', 'PowerVault MD1400', 2, bays(12, 4, 3, 'horizontal'), modules=('EMM 0', 'EMM 1'), ports=2),
    shelf('Dell', 'PowerVault MD1420', 2, bays(24, 24, 1), modules=('EMM 0', 'EMM 1'), ports=2),

    # ── HPE ProLiant ────────────────────────────────────────────────────
    server('HPE', 'ProLiant DL360 Gen8', 1, bays(8, 4, 2, 'horizontal'), bmc=('iLO', 'iLO 4'), slots=(1, 2)),
    server('HPE', 'ProLiant DL360 Gen9', 1, bays(8, 4, 2, 'horizontal'), bmc=('iLO', 'iLO 4'), slots=(1, 2, 3)),
    server('HPE', 'ProLiant DL360 Gen10', 1, bays(8, 4, 2, 'horizontal'), bmc=('iLO', 'iLO 5'), slots=(1, 2, 3)),
    server('HPE', 'ProLiant DL380 Gen8', 2, bays(8, 8, 1), bmc=('iLO', 'iLO 4'), slots=(1, 2, 3, 4, 5, 6)),
    server('HPE', 'ProLiant DL380 Gen9', 2, bays(12, 4, 3, 'horizontal'), psu_place='stack', bmc=('iLO', 'iLO 4'), slots=(1, 2, 3, 4, 5, 6), note=SRC + '; 12 LFF front cage'),
    server('HPE', 'ProLiant DL380 Gen10', 2, bays(24, 24, 1), psu_place='stack', bmc=('iLO', 'iLO 5'), slots=(1, 2, 3, 4, 5, 6, 7, 8), note=SRC + '; 24 SFF (3 cages of 8)'),
    server('HPE', 'ProLiant DL20 Gen10', 1, bays(4, 2, 2, 'horizontal'), nics=2, psus=1, bmc=('iLO', 'iLO 5'), slots=(1, 2)),
    tower('HPE', 'ProLiant ML350 Gen9', bays(8, 2, 4, 'horizontal'), nics=4, psus=2, slots=9, bmc='iLO 4', units=5),
    tower('HPE', 'ProLiant ML350 Gen10', bays(8, 2, 4, 'horizontal'), nics=4, psus=2, slots=8, bmc='iLO 5', units=4),
    tower('HPE', 'ProLiant ML110 Gen10', bays(4, 1, 4, 'horizontal'), nics=2, slots=3, bmc='iLO 5'),
    tower('HPE', 'ProLiant ML30 Gen10', bays(4, 1, 4, 'horizontal'), nics=2, slots=4, bmc='iLO 5'),
    tower('HPE', 'ProLiant MicroServer Gen10 Plus', bays(4, 4, 1), nics=4, slots=1, bmc='iLO 5 (option)', optical=False, usb=2, note=SRC + '; 4 non-hot-plug LFF bays behind the door'),
    blade('HPE', 'BladeSystem c7000', 10, 16, 8, 2, 6, 10, 8, 2),
    blade('HPE', 'BladeSystem c3000', 6, 8, 4, 2, 6, 6, 4, 1),
    shelf('HPE', 'D2600', 2, bays(12, 4, 3, 'horizontal'), modules=('I/O A', 'I/O B'), ports=2),
    shelf('HPE', 'D2700', 2, bays(25, 25, 1), modules=('I/O A', 'I/O B'), ports=2),
    shelf('HPE', 'D3600', 2, bays(12, 4, 3, 'horizontal'), modules=('I/O A', 'I/O B'), ports=2, stacked=True),
    shelf('HPE', 'D3700', 2, bays(25, 5, 5, 'horizontal'), modules=('I/O A', 'I/O B'), ports=2, stacked=True),
    shelf('HPE', 'MSA 2040 SAN', 2, bays(24, 24, 1), modules=('Controller A', 'Controller B'), ports=4, note=SRC + '; host ports FC/iSCSI per controller'),

    # ── HP / Aruba switches ─────────────────────────────────────────────
    switch('HP', 'ProCurve 2650', 48, 2, label='10/100', uplink_label='10/100/1000 · mini-GBIC', console='serial', combo=False),
    switch('HP', 'ProCurve 2810-24G', 24, 4, combo=True, uplink_label='dual-personality SFP', console='serial'),
    switch('HP', 'ProCurve 2810-48G', 48, 4, combo=True, uplink_label='dual-personality SFP', console='serial'),
    switch('HP', 'ProCurve 2510-24', 24, 2, label='10/100', uplink_label='10/100/1000 · mini-GBIC', console='serial', combo=False),
    switch('HPE', 'Aruba 2530-24G', 24, 4, console='rj45'),
    switch('HPE', 'Aruba 2530-48G', 48, 4, console='rj45'),
    switch('HPE', 'Aruba 2530-24G-PoE+', 24, 4, poe=24, console='rj45'),
    switch('HPE', 'Aruba 2920-24G', 24, 4, combo=True, uplink_label='dual-personality SFP', console='rj45'),
    switch('HPE', 'Aruba 2930F-24G-4SFP+', 24, 4, uplink_label='SFP+ 10G', console='rj45'),
    switch('HPE', 'OfficeConnect 1820-24G', 24, 2),
    switch('HPE', 'OfficeConnect 1920S-24G', 24, 2),

    # ── MikroTik ────────────────────────────────────────────────────────
    router('MikroTik', 'hAP ac2', 5, [1], desktop=True),
    router('MikroTik', 'hEX RB750Gr3', 5, [1], desktop=True),
    router('MikroTik', 'hEX S RB760iGS', 5, [1], sfp=1, desktop=True, note=SRC + '; 5 GbE + 1 SFP'),
    router('MikroTik', 'RB5009UG+S+IN', 8, [1], sfp=1, desktop=True, note=SRC + '; port 1 is 2.5 GbE, 2–8 GbE, SFP+ 10G'),
    router('MikroTik', 'RB4011iGS+RM', 10, [1], sfp=1, desktop=False, block=5, rows=2, note=SRC + '; 10 GbE + SFP+ 10G, 1U'),
    router('MikroTik', 'CCR2004-16G-2S+', 16, [1], sfp=2, desktop=False, block=8, rows=2, note=SRC + '; 16 GbE + 2 SFP+, 1U'),
    switch('MikroTik', 'CRS326-24G-2S+RM', 24, 2, uplink_label='SFP+ 10G', console='serial'),
    switch('MikroTik', 'CRS328-24P-4S+RM', 24, 4, uplink_label='SFP+ 10G', poe=24, console='serial'),
    switch('MikroTik', 'CRS354-48G-4S+2Q+RM', 48, 6, uplink_label='SFP+ / QSFP+', console='serial', note=SRC + '; 4 SFP+ and 2 QSFP+ 40G'),
    switch('MikroTik', 'CRS317-1G-16S+RM', 1, 16, block=1, uplink_label='SFP+ 10G', console='serial', rows=1),
    switch('MikroTik', 'CRS305-1G-4S+IN', 1, 4, block=1, uplink_label='SFP+ 10G', desktop=True, rows=1),
    switch('MikroTik', 'CRS309-1G-8S+IN', 1, 8, block=1, uplink_label='SFP+ 10G', desktop=True, rows=1),
    switch('MikroTik', 'CSS610-8G-2S+IN', 8, 2, block=8, uplink_label='SFP+ 10G', desktop=True, rows=1),

    # ── Netgear ─────────────────────────────────────────────────────────
    switch('Netgear', 'GS305', 5, block=5, rows=1, desktop=True),
    switch('Netgear', 'GS308E', 8, block=8, rows=1, desktop=True),
    switch('Netgear', 'GS108E', 8, block=8, rows=1, desktop=True),
    switch('Netgear', 'GS110TP', 8, 2, block=8, rows=1, poe=8, desktop=True),
    switch('Netgear', 'GS324T', 24, 2),
    switch('Netgear', 'GS724T', 24, 2, combo=True, uplink_label='SFP (shared)'),
    switch('Netgear', 'GS748T', 48, 4, combo=True, uplink_label='SFP (shared)'),
    switch('Netgear', 'GS752TP', 48, 4, poe=48),

    # ── TP-Link ─────────────────────────────────────────────────────────
    switch('TP-Link', 'TL-SG105', 5, block=5, rows=1, desktop=True),
    switch('TP-Link', 'TL-SG108E', 8, block=8, rows=1, desktop=True),
    switch('TP-Link', 'TL-SG1016D', 16, block=8, desktop=True),
    switch('TP-Link', 'TL-SG1024', 24),
    switch('TP-Link', 'TL-SG2428P', 24, 4, poe=24, console='rj45'),
    switch('TP-Link', 'TL-SG3428', 24, 4, console='rj45'),
    switch('TP-Link', 'TL-SG3452', 48, 4, console='rj45'),
    switch('TP-Link', 'TL-SX3008F', 0, 8, block=1, uplink_label='SFP+ 10G', rows=1, console='rj45'),
    router('TP-Link', 'ER605', 5, [1, 2, 3, 4], wan_label='WAN (ports 2–4 WAN/LAN)', note=SRC + ' (v2): port 1 WAN, 2–4 WAN/LAN, 5 LAN; listings disagree, no SFP'),
    router('TP-Link', 'Archer VR2100v', 4, [5], wan_label='DSL (RJ11)', note='TP-Link datasheet: VDSL/ADSL RJ11 WAN, 4 × 1 GbE LAN (LAN 4 can be Ethernet WAN), 1 × USB 2.0, Wi-Fi 5 AC2100'),

    # ── D-Link ──────────────────────────────────────────────────────────
    switch('D-Link', 'DGS-1005D', 5, block=5, rows=1, desktop=True),
    switch('D-Link', 'DGS-1100-08', 8, block=8, rows=1, desktop=True),
    switch('D-Link', 'DGS-1016D', 16, block=8, desktop=True),
    switch('D-Link', 'DGS-1024D', 24),
    switch('D-Link', 'DES-1024D', 24, label='10/100'),
    switch('D-Link', 'DGS-1210-10P', 10, 2, block=8, rows=1, poe=8, desktop=True, note=SRC + '; 8 PoE GbE + 2 SFP'),
    switch('D-Link', 'DGS-1210-28', 24, 4, uplink_label='SFP (25–28 combo)'),
    switch('D-Link', 'DGS-1210-52', 48, 4, uplink_label='SFP (combo)'),

    # ── ISP routers / ONT ───────────────────────────────────────────────
    router('Halny', 'HL-4GXV-F', 4, [5], wan_label='GPON', note='seller listings (no official datasheet found): GPON SC/APC, 4 GbE LAN, 1 FXS, Wi-Fi 6'),

    # ── Dell — newer generations ────────────────────────────────────────
    server('Dell', 'PowerEdge R250', 1, bays(4, 4, 1, 'horizontal'), nics=2, psus=1, slots=(1, 2), bmc=('iDRAC', 'iDRAC9')),
    server('Dell', 'PowerEdge R650', 1, bays(10, 5, 2, 'horizontal'), nics=2, psu_place='sides', slots=(1, 2, 3), bmc=('iDRAC', 'iDRAC9'), chip='OCP 3.0'),
    server('Dell', 'PowerEdge R660', 1, bays(10, 5, 2, 'horizontal'), nics=2, psu_place='sides', slots=(1, 2, 3), bmc=('iDRAC', 'iDRAC9'), chip='OCP 3.0'),
    server('Dell', 'PowerEdge R750', 2, bays(12, 4, 3, 'horizontal'), nics=2, psu_place='sides', slots=(1, 2, 3, 4, 5, 6, 7, 8), bmc=('iDRAC', 'iDRAC9'), chip='OCP 3.0'),
    server('Dell', 'PowerEdge R760', 2, bays(12, 4, 3, 'horizontal'), nics=2, psu_place='sides', slots=(1, 2, 3, 4, 5, 6, 7, 8), bmc=('iDRAC', 'iDRAC9'), chip='OCP 3.0'),
    tower('Dell', 'PowerEdge T150', bays(4, 1, 4, 'horizontal'), nics=2, slots=4, bmc='iDRAC9'),
    tower('Dell', 'PowerEdge T350', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=4, bmc='iDRAC9'),
    tower('Dell', 'PowerEdge T550', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=6, bmc='iDRAC9', units=5),

    # ── HPE — newer generations ─────────────────────────────────────────
    server('HPE', 'ProLiant DL360 Gen10 Plus', 1, bays(8, 4, 2, 'horizontal'), bmc=('iLO', 'iLO 5'), slots=(1, 2, 3), chip='OCP 3.0'),
    server('HPE', 'ProLiant DL380 Gen10 Plus', 2, bays(12, 4, 3, 'horizontal'), psu_place='stack', bmc=('iLO', 'iLO 5'), slots=(1, 2, 3, 4, 5, 6, 7, 8), chip='OCP 3.0'),
    server('HPE', 'ProLiant DL360 Gen11', 1, bays(8, 4, 2, 'horizontal'), bmc=('iLO', 'iLO 6'), slots=(1, 2, 3), chip='OCP 3.0'),
    server('HPE', 'ProLiant DL380 Gen11', 2, bays(12, 4, 3, 'horizontal'), psu_place='stack', bmc=('iLO', 'iLO 6'), slots=(1, 2, 3, 4, 5, 6, 7, 8), chip='OCP 3.0'),
    tower('HPE', 'ProLiant ML350 Gen11', bays(8, 2, 4, 'horizontal'), nics=4, psus=2, slots=8, bmc='iLO 6', units=4),

    # ── Lenovo ──────────────────────────────────────────────────────────
    server('Lenovo', 'ThinkSystem SR250', 1, bays(4, 4, 1, 'horizontal'), nics=2, psus=2, slots=(1, 2), bmc=('XCC', 'XClarity Controller')),
    server('Lenovo', 'ThinkSystem SR630', 1, bays(10, 10, 1), nics=4, slots=(1, 2, 3), bmc=('XCC', 'XClarity Controller')),
    server('Lenovo', 'ThinkSystem SR650', 2, bays(12, 4, 3, 'horizontal'), nics=4, slots=(1, 2, 3, 4, 5, 6), bmc=('XCC', 'XClarity Controller')),
    server('Lenovo', 'System x3650 M5', 2, bays(8, 4, 2, 'horizontal'), nics=4, slots=(1, 2, 3, 4, 5, 6), bmc=('IMM', 'IMM2')),
    tower('Lenovo', 'ThinkSystem ST250', bays(4, 1, 4, 'horizontal'), nics=2, slots=4, bmc='XCC'),
    tower('Lenovo', 'ThinkSystem ST550', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=6, bmc='XCC', units=4),

    # ── Fujitsu ─────────────────────────────────────────────────────────
    server('Fujitsu', 'PRIMERGY RX2530 M5', 1, bays(10, 10, 1), nics=2, slots=(1, 2, 3), bmc=('iRMC', 'iRMC S5')),
    server('Fujitsu', 'PRIMERGY RX2540 M5', 2, bays(12, 4, 3, 'horizontal'), nics=2, slots=(1, 2, 3, 4, 5, 6), bmc=('iRMC', 'iRMC S5')),
    tower('Fujitsu', 'PRIMERGY TX1330 M4', bays(4, 1, 4, 'horizontal'), nics=2, slots=4, bmc='iRMC S5'),

    # ── Supermicro chassis ──────────────────────────────────────────────
    server('Supermicro', 'SC815 (1U, 4 LFF)', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('IPMI', 'BMC'), match='SC815'),
    server('Supermicro', 'SC826 (2U, 12 LFF)', 2, bays(12, 4, 3, 'horizontal'), nics=2, slots=(1, 2, 3, 4, 5, 6, 7), bmc=('IPMI', 'BMC'), match='SC826'),
    server('Supermicro', 'SC216 (2U, 24 SFF)', 2, bays(24, 24, 1), nics=2, slots=(1, 2, 3, 4, 5, 6, 7), bmc=('IPMI', 'BMC'), match='SC216'),
    server('Supermicro', 'SC836 (3U, 16 LFF)', 3, bays(16, 4, 4, 'horizontal'), nics=2, slots=(1, 2, 3, 4, 5, 6, 7), bmc=('IPMI', 'BMC'), match='SC836'),
    server('Supermicro', 'SC846 (4U, 24 LFF)', 4, bays(24, 4, 6, 'horizontal'), nics=2, slots=(1, 2, 3, 4, 5, 6, 7), bmc=('IPMI', 'BMC'), match='SC846'),

    # ── NAS ─────────────────────────────────────────────────────────────
    server('Synology', 'RackStation RS822+', 1, bays(4, 4, 1, 'horizontal'), nics=4, psus=1, slots=(1,), bmc=('—', 'none'), lcd=False, vga=False),
    server('Synology', 'RackStation RS1221+', 2, bays(8, 4, 2, 'horizontal'), nics=4, psus=1, slots=(1,), bmc=('—', 'none'), lcd=False, vga=False, note=SRC + '; retailer listings'),
    server('Synology', 'RackStation RS2423+', 2, bays(12, 4, 3, 'horizontal'), nics=2, psus=1, slots=(1,), bmc=('—', 'none'), lcd=False, vga=False, chip='1 GbE + 10 GbE'),
    server('Synology', 'RackStation RS3621xs+', 2, bays(12, 4, 3, 'horizontal'), nics=4, slots=(1, 2), bmc=('—', 'none'), lcd=False, vga=False, chip='1 GbE + 2 × 10 GbE'),
    shelf('Synology', 'RX1217', 2, bays(12, 4, 3, 'horizontal'), modules=('Expansion',), ports=1, psus=1),
    tower('Synology', 'DiskStation DS224+', bays(2, 2, 1), nics=2, slots=0, optical=False, usb=1),
    tower('Synology', 'DiskStation DS423+', bays(4, 4, 1), nics=2, slots=0, optical=False, usb=1),
    tower('Synology', 'DiskStation DS920+', bays(4, 4, 1), nics=2, slots=0, optical=False, usb=1),
    tower('Synology', 'DiskStation DS923+', bays(4, 4, 1), nics=2, slots=1, optical=False, usb=1),
    tower('Synology', 'DiskStation DS1522+', bays(5, 5, 1), nics=4, slots=1, optical=False, usb=1),
    tower('Synology', 'DiskStation DS1821+', bays(8, 4, 2), nics=4, slots=1, optical=False, usb=1),
    server('QNAP', 'TS-432PXU', 1, bays(4, 4, 1, 'horizontal'), nics=4, psus=1, slots=(1,), bmc=('—', 'none'), lcd=False, vga=False, chip='2 × 2.5 GbE + 2 × SFP+'),
    server('QNAP', 'TS-873AU-RP', 2, bays(8, 4, 2, 'horizontal'), nics=4, slots=(1,), bmc=('—', 'none'), lcd=False, vga=False),
    server('QNAP', 'TS-1673AU-RP', 3, bays(16, 4, 4, 'horizontal'), nics=4, slots=(1, 2), bmc=('—', 'none'), lcd=False, vga=False),
    tower('QNAP', 'TS-251D', bays(2, 2, 1), nics=1, slots=1, optical=False, usb=1),
    tower('QNAP', 'TS-464', bays(4, 4, 1), nics=2, slots=1, optical=False, usb=1),

    # ── NetApp shelves ──────────────────────────────────────────────────
    shelf('NetApp', 'DS4246', 4, bays(24, 4, 6, 'horizontal'), modules=('IOM6 A', 'IOM6 B'), ports=2, psus=4),
    shelf('NetApp', 'DS2246', 2, bays(24, 24, 1), modules=('IOM6 A', 'IOM6 B'), ports=2),

    # ── Ubiquiti UniFi ──────────────────────────────────────────────────
    switch('Ubiquiti', 'UniFi USW-Flex-Mini', 5, block=5, rows=1, desktop=True),
    switch('Ubiquiti', 'UniFi USW-Lite-8-PoE', 8, block=8, rows=1, poe=4, desktop=True),
    switch('Ubiquiti', 'UniFi USW-Lite-16-PoE', 16, block=8, poe=8, desktop=True, note=SRC + '; retailer listings'),
    switch('Ubiquiti', 'UniFi USW-24', 24, 2),
    switch('Ubiquiti', 'UniFi USW-24-PoE', 24, 2, poe=16),
    switch('Ubiquiti', 'UniFi USW-48', 48, 4),
    switch('Ubiquiti', 'UniFi USW-Pro-24', 24, 2, uplink_label='SFP+ 10G'),
    switch('Ubiquiti', 'UniFi USW-Pro-24-PoE', 24, 2, uplink_label='SFP+ 10G', poe=24),
    switch('Ubiquiti', 'UniFi USW-Pro-48', 48, 4, uplink_label='SFP+ 10G'),
    switch('Ubiquiti', 'UniFi USW-Pro-48-PoE', 48, 4, uplink_label='SFP+ 10G', poe=48),
    switch('Ubiquiti', 'UniFi USW-Aggregation', 0, 8, block=1, rows=1, uplink_label='SFP+ 10G'),
    router('Ubiquiti', 'UniFi Dream Machine Pro', 9, [9], sfp=2, desktop=False, block=8, rows=2, note=SRC + '; 8 LAN + 1 GbE WAN + 2 SFP+ (WAN / LAN), 1U'),
    router('Ubiquiti', 'UniFi Dream Machine SE', 9, [9], sfp=2, desktop=False, block=8, rows=2, note=SRC + '; 8 LAN (PoE) + 2.5 GbE WAN + 2 SFP+, 1U'),
    router('Ubiquiti', 'UniFi Cloud Gateway Ultra', 5, [5], label='1 / 2.5 GbE', note=SRC + '; 4 LAN + 2.5 GbE WAN'),
    router('Ubiquiti', 'UniFi Security Gateway', 3, [1]),

    # ── Cisco ───────────────────────────────────────────────────────────
    switch('Cisco', 'Catalyst 2960-24TT-L', 24, 2, label='10/100', uplink_label='10/100/1000', console='rj45', combo=False),
    switch('Cisco', 'Catalyst 2960G-24TC-L', 24, 4, combo=True, uplink_label='dual-purpose SFP', console='rj45'),
    switch('Cisco', 'Catalyst 2960X-24TS-L', 24, 4, console='rj45', note=SRC + '; 24 GbE + 4 SFP, listings disagree on uplinks'),
    switch('Cisco', 'Catalyst 2960X-48TS-L', 48, 4, console='rj45'),
    switch('Cisco', 'Catalyst 2960X-48FPD-L', 48, 2, uplink_label='SFP+ 10G', poe=48, console='rj45'),
    switch('Cisco', 'Catalyst 3750X-48P', 48, 4, poe=48, console='rj45', uplink_label='network module (4 × SFP)'),
    switch('Cisco', 'Catalyst 9200-24P', 24, 4, poe=24, console='rj45', uplink_label='network module (4 × SFP)'),
    switch('Cisco', 'Catalyst 9300-48P', 48, 4, poe=48, console='rj45', uplink_label='network module'),
    switch('Cisco', 'CBS350-24T-4G', 24, 4, console='rj45'),
    switch('Cisco', 'SG350-28', 28, 4, combo=True, uplink_label='SFP (2 combo + 2)', console='rj45'),
    router('Cisco', 'ISR 4331', 3, [1], label='GbE (2 combo SFP)', desktop=False, note=SRC + '; 3 GbE WAN (2 SFP combo), NIM slots'),
    router('Cisco', 'ASA 5506-X', 8, [1], label='GbE'),

    # ── Juniper / Zyxel ─────────────────────────────────────────────────
    switch('Juniper', 'EX2300-24T', 24, 4, uplink_label='SFP+ 10G', console='rj45'),
    switch('Juniper', 'EX2300-48P', 48, 4, uplink_label='SFP+ 10G', poe=48, console='rj45'),
    switch('Juniper', 'EX3400-48P', 48, 6, uplink_label='SFP+ / QSFP+', poe=48, console='rj45'),
    router('Juniper', 'SRX300', 6, [1], sfp=2),
    switch('Zyxel', 'GS1900-8', 8, block=8, rows=1, desktop=True),
    switch('Zyxel', 'GS1900-24', 24, 2),
    switch('Zyxel', 'XGS1930-28', 24, 4, uplink_label='SFP+ 10G'),
    router('Zyxel', 'USG FLEX 100', 5, [1]),

    # ── more MikroTik / TP-Link / D-Link / Netgear ──────────────────────
    router('MikroTik', 'hAP ax3', 5, [1], label='1 / 2.5 GbE'),
    router('MikroTik', 'RB1100AHx4', 13, [1], desktop=False, block=5, rows=2),
    router('MikroTik', 'CCR2116-12G-4S+', 13, [1], sfp=4, desktop=False, block=6, rows=2, note=SRC + '; 12 GbE + 1 management + 4 SFP+'),
    switch('MikroTik', 'CRS112-8P-4S-IN', 8, 4, block=8, rows=1, poe=8, desktop=True),
    switch('MikroTik', 'CRS310-8G+2S+IN', 8, 2, block=8, rows=1, label='2.5 GbE', uplink_label='SFP+ 10G', desktop=True),
    switch('TP-Link', 'TL-SG3210', 8, 2, block=8, rows=1, console='rj45', desktop=True),  # 294 mm box, not a 19-inch panel
    switch('TP-Link', 'TL-SG2210P', 8, 2, block=8, rows=1, poe=8, desktop=True),
    switch('TP-Link', 'TL-SG3428X', 24, 4, uplink_label='SFP+ 10G', console='rj45'),
    switch('D-Link', 'DGS-1210-24P', 24, 4, combo=True, poe=20, uplink_label='combo SFP'),
    switch('Netgear', 'GS316', 16, block=8, desktop=True),

    # ── Dell PowerEdge — older generations (9th–14th) ───────────────────
    server('Dell', 'PowerEdge 1950', 1, bays(2, 2, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('DRAC', 'DRAC 5')),
    server('Dell', 'PowerEdge 2950', 2, bays(6, 3, 2, 'horizontal'), nics=2, slots=(1, 2, 3), bmc=('DRAC', 'DRAC 5')),
    server('Dell', 'PowerEdge R200', 1, bays(2, 2, 1, 'horizontal'), nics=2, psus=1, slots=(1, 2), bmc=('BMC', 'BMC'), note=SRC + '; cabled drives'),
    server('Dell', 'PowerEdge R300', 1, bays(2, 2, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('BMC', 'BMC')),
    server('Dell', 'PowerEdge R210', 1, bays(2, 2, 1, 'horizontal'), nics=2, psus=1, slots=(1,), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R210 II', 1, bays(2, 2, 1, 'horizontal'), nics=2, psus=1, slots=(1,), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R310', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R410', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1,), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R415', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1,), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R510', 2, bays(8, 4, 2, 'horizontal'), psu_place='stack', nics=2, slots=(1, 2, 3, 4), bmc=('iDRAC', 'iDRAC6'), note=SRC + '; 8 or 12 LFF backplane'),
    server('Dell', 'PowerEdge R515', 2, bays(8, 4, 2, 'horizontal'), psu_place='stack', nics=2, slots=(1, 2, 3, 4), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R810', 2, bays(6, 3, 2, 'horizontal'), lcd=True, slots=(1, 2, 3, 4, 5, 6), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R815', 2, bays(6, 3, 2, 'horizontal'), lcd=True, slots=(1, 2, 3, 4, 5, 6), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R910', 4, bays(16, 16, 1), lcd=True, psus=4, slots=(1, 2, 3, 4, 5, 6, 7), bmc=('iDRAC', 'iDRAC6')),
    server('Dell', 'PowerEdge R320', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('iDRAC', 'iDRAC7')),
    server('Dell', 'PowerEdge R420', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('iDRAC', 'iDRAC7')),
    server('Dell', 'PowerEdge R520', 2, bays(8, 4, 2, 'horizontal'), psu_place='stack', nics=2, slots=(1, 2, 3, 4, 5), bmc=('iDRAC', 'iDRAC7')),
    server('Dell', 'PowerEdge R820', 2, bays(16, 16, 1), lcd=True, slots=(1, 2, 3, 4, 5, 6, 7), bmc=('iDRAC', 'iDRAC7')),
    server('Dell', 'PowerEdge R920', 4, bays(24, 24, 1), lcd=True, slots=(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), bmc=('iDRAC', 'iDRAC7')),
    server('Dell', 'PowerEdge R230', 1, bays(4, 4, 1, 'horizontal'), nics=2, psus=1, slots=(1, 2), bmc=('iDRAC', 'iDRAC8')),
    server('Dell', 'PowerEdge R830', 2, bays(16, 16, 1), lcd=True, slots=(1, 2, 3, 4, 5, 6, 7), bmc=('iDRAC', 'iDRAC8')),
    server('Dell', 'PowerEdge R930', 4, bays(24, 24, 1), lcd=True, slots=(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), bmc=('iDRAC', 'iDRAC8')),
    server('Dell', 'PowerEdge R240', 1, bays(4, 4, 1, 'horizontal'), nics=2, psus=1, slots=(1, 2), bmc=('iDRAC', 'iDRAC9')),
    server('Dell', 'PowerEdge R340', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('iDRAC', 'iDRAC9')),
    server('Dell', 'PowerEdge R440', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('iDRAC', 'iDRAC9')),
    server('Dell', 'PowerEdge R540', 2, bays(12, 4, 3, 'horizontal'), psu_place='stack', nics=2, slots=(1, 2, 3, 4, 5), bmc=('iDRAC', 'iDRAC9')),
    server('Dell', 'PowerEdge R840', 2, bays(24, 24, 1), psu_place='stack', slots=(1, 2, 3, 4, 5, 6), bmc=('iDRAC', 'iDRAC9')),
    server('Dell', 'PowerEdge R940', 3, bays(24, 24, 1), psu_place='sides', slots=(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), bmc=('iDRAC', 'iDRAC9')),
    tower('Dell', 'PowerEdge T110', bays(4, 1, 4, 'horizontal'), nics=1, slots=4, bmc='iDRAC6 (option)', note=SRC + '; cabled drives'),
    tower('Dell', 'PowerEdge T110 II', bays(4, 1, 4, 'horizontal'), nics=1, slots=4, bmc='iDRAC6 (option)', note=SRC + '; cabled drives'),
    tower('Dell', 'PowerEdge T310', bays(4, 1, 4, 'horizontal'), nics=1, slots=5, bmc='iDRAC6'),
    tower('Dell', 'PowerEdge T410', bays(6, 2, 3, 'horizontal'), nics=2, psus=2, slots=5, bmc='iDRAC6'),
    tower('Dell', 'PowerEdge T610', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=5, bmc='iDRAC6', units=5),
    tower('Dell', 'PowerEdge T710', bays(8, 2, 4, 'horizontal'), nics=4, psus=2, slots=6, bmc='iDRAC6', units=5),
    tower('Dell', 'PowerEdge T420', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=6, bmc='iDRAC7', units=5),
    tower('Dell', 'PowerEdge T620', bays(12, 3, 4, 'horizontal'), nics=2, psus=2, slots=7, bmc='iDRAC7', units=5),
    tower('Dell', 'PowerEdge T130', bays(4, 1, 4, 'horizontal'), nics=2, slots=4, bmc='iDRAC8'),
    tower('Dell', 'PowerEdge T340', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=4, bmc='iDRAC9'),
    tower('Dell', 'PowerEdge T440', bays(8, 2, 4, 'horizontal'), nics=2, psus=2, slots=5, bmc='iDRAC9', units=5),
    tower('Dell', 'PowerEdge T640', bays(18, 3, 6, 'horizontal'), nics=2, psus=2, slots=9, bmc='iDRAC9', units=5),
    shelf('Dell', 'PowerVault MD1000', 3, bays(15, 15, 1), modules=('EMM A', 'EMM B'), ports=2),
    shelf('Dell', 'PowerVault MD1120', 2, bays(24, 24, 1), modules=('EMM A', 'EMM B'), ports=2),

    # ── HPE ProLiant — older generations (G5–Gen9) ──────────────────────
    server('HPE', 'ProLiant DL360 G5', 1, bays(6, 3, 2, 'horizontal'), nics=2, slots=(1, 2), bmc=('iLO', 'iLO 2')),
    server('HPE', 'ProLiant DL360 G6', 1, bays(8, 4, 2, 'horizontal'), nics=2, slots=(1, 2), bmc=('iLO', 'iLO 2')),
    server('HPE', 'ProLiant DL360 G7', 1, bays(8, 4, 2, 'horizontal'), nics=4, slots=(1, 2), bmc=('iLO', 'iLO 3')),
    server('HPE', 'ProLiant DL380 G5', 2, bays(8, 8, 1), nics=2, slots=(1, 2, 3), bmc=('iLO', 'iLO 2')),
    server('HPE', 'ProLiant DL380 G6', 2, bays(8, 8, 1), nics=4, slots=(1, 2, 3, 4, 5, 6), bmc=('iLO', 'iLO 2')),
    server('HPE', 'ProLiant DL380 G7', 2, bays(8, 8, 1), nics=4, slots=(1, 2, 3, 4, 5, 6), bmc=('iLO', 'iLO 3')),
    server('HPE', 'ProLiant DL360p Gen8', 1, bays(8, 4, 2, 'horizontal'), slots=(1, 2), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL380p Gen8', 2, bays(8, 8, 1), slots=(1, 2, 3, 4, 5, 6), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL380e Gen8', 2, bays(12, 4, 3, 'horizontal'), slots=(1, 2, 3, 4, 5, 6), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL320e Gen8', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL160 G6', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('LO100', 'Lights-Out 100')),
    server('HPE', 'ProLiant DL180 G6', 2, bays(12, 4, 3, 'horizontal'), nics=2, slots=(1, 2, 3, 4, 5, 6), bmc=('LO100', 'Lights-Out 100')),
    server('HPE', 'ProLiant DL20 Gen9', 1, bays(4, 2, 2, 'horizontal'), nics=2, psus=1, slots=(1, 2), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL60 Gen9', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL80 Gen9', 2, bays(8, 4, 2, 'horizontal'), nics=2, slots=(1, 2, 3, 4, 5, 6), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL120 Gen9', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2, 3), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL160 Gen9', 1, bays(4, 4, 1, 'horizontal'), nics=2, slots=(1, 2, 3), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL180 Gen9', 2, bays(8, 4, 2, 'horizontal'), psu_place='stack', nics=2, slots=(1, 2, 3, 4, 5, 6), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL560 Gen9', 2, bays(8, 8, 1), psu_place='stack', slots=(1, 2, 3, 4, 5, 6, 7), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL580 Gen9', 4, bays(10, 10, 1), slots=(1, 2, 3, 4, 5, 6, 7, 8, 9), bmc=('iLO', 'iLO 4')),
    server('HPE', 'ProLiant DL385 Gen10', 2, bays(8, 4, 2, 'horizontal'), psu_place='stack', slots=(1, 2, 3, 4, 5, 6, 7, 8), bmc=('iLO', 'iLO 5')),
    tower('HPE', 'ProLiant ML350 G6', bays(6, 2, 3, 'horizontal'), nics=2, psus=2, slots=9, bmc='iLO 2', units=5),
    tower('HPE', 'ProLiant ML350p Gen8', bays(8, 2, 4, 'horizontal'), nics=4, psus=2, slots=9, bmc='iLO 4', units=5),
    tower('HPE', 'ProLiant ML310e Gen8', bays(4, 1, 4, 'horizontal'), nics=2, slots=4, bmc='iLO 4'),
    tower('HPE', 'ProLiant ML150 Gen9', bays(4, 1, 4, 'horizontal'), nics=2, psus=2, slots=6, bmc='iLO 4', units=5),
    tower('HPE', 'ProLiant ML110 Gen9', bays(4, 1, 4, 'horizontal'), nics=2, slots=5, bmc='iLO 4'),
    tower('HPE', 'ProLiant MicroServer N40L', bays(4, 4, 1), nics=1, slots=2, optical=True, usb=4),
    tower('HPE', 'ProLiant MicroServer N54L', bays(4, 4, 1), nics=1, slots=2, optical=True, usb=4),
    tower('HPE', 'ProLiant MicroServer Gen8', bays(4, 4, 1), nics=2, slots=1, bmc='iLO 4', optical=True, usb=2),
    shelf('HPE', 'StorageWorks MSA60', 2, bays(12, 4, 3, 'horizontal'), modules=('I/O A', 'I/O B'), ports=2),
    shelf('HPE', 'StorageWorks MSA70', 2, bays(25, 25, 1), modules=('I/O A', 'I/O B'), ports=2),

    # ── generic ─────────────────────────────────────────────────────────
    server('Generic', '2U server, 8 LFF', 2, bays(8, 4, 2, 'horizontal'), nics=2, slots=(1, 2, 3), bmc=('BMC', 'BMC'), note='generic layout'),
    server('Generic', '4U storage server, 24 LFF', 4, bays(24, 4, 6, 'horizontal'), nics=2, slots=(1, 2, 3, 4), bmc=('BMC', 'BMC'), note='generic layout'),
    tower('Generic', 'Tower PC', bays(2, 1, 2, 'horizontal'), nics=1, slots=3, note='generic layout'),
    router('Generic', 'Home router (4 LAN + WAN)', 5, [5], note='generic layout'),
    patch('Patch panel, 24 RJ45', 24),
    patch('Patch panel, 48 RJ45, 1U', 48),
    patch('Patch panel, 48 RJ45, 2U', 48, units=2),
    patch('Patch panel, 12 RJ45, 10 inch', 12, width=0.5),
    patch('Fiber patch panel, 24 LC', 24, fiber=True),
]


LAYOUTS = os.path.join(os.path.dirname(__file__), 'device-layouts')
VERIFIED = json.load(open(os.path.join(os.path.dirname(__file__), 'device-catalog-verified.json')))


def apply_fixes(t):
    """values checked against the NetBox devicetype-library replace ours; the source says what was checked"""
    fix = VERIFIED['fixes'].get(t['id'], {})
    if 'nics' in fix: t['back']['nics']['count'] = fix['nics']
    if 'psus' in fix: t['back']['psus']['count'] = fix['psus']
    if 'console' in fix: t['console'] = fix['console']
    if 'poe' in fix: t['poe'] = fix['poe']
    if 'copper' in fix or 'sfp' in fix:
        copper = fix.get('copper', t['ports']['count'])
        sfp = fix.get('sfp', len(t['sfp']))
        t['ports']['count'] = copper
        t['ports']['block'] = min(t['ports']['block'], copper) or 1
        t['sfp'] = list(range(copper + 1, copper + sfp + 1))
        t['uplinks'] = {'ports': t['sfp'] or t['uplinks']['ports'][:0], 'label': fix.get('uplink_label', t['uplinks']['label'])}
        if t.get('poe'): t['poe'] = [p for p in t['poe'] if p <= copper]
    lib = VERIFIED['verified'].get(t['id'])
    web = VERIFIED.get('web', {}).get(t['id'])
    if web and not lib:
        t['source'] = f"checked on the web: {web}" + ('; fixed: ' + ', '.join(fix) if fix else '') + ('' if t['source'] == SRC else f"; {t['source']}")
    if lib:
        t['source'] = f"checked against NetBox devicetype-library ({lib})" + ('; fixed: ' + ', '.join(fix) if fix else '') + ('' if t['source'] == SRC else f"; {t['source']}")
    return t


def reconcile(t, layout):
    """the drawn panel is the checked one (Visio, vendor figures): counts the app relies on follow it"""
    if t['kind'] not in ('server', 'tower', 'shelf'):
        return t
    rear, front = layout.get('rear', []), layout.get('front', [])
    of = lambda side, typ: [e for e in side if e.get('type') == typ]
    nics = sum(e.get('count', 1) for e in of(rear, 'nic'))
    psus = len(of(rear, 'psu')) or len(of(front, 'psu'))
    slots = sorted({int(m.group(1)) for e in of(rear, 'slot') for m in [re.match(r'PCIe\s*(\d+)', e.get('label', ''))] if m})
    bay_els = of(front, 'bays')
    back, fr = t['back'], t['front']
    if t['kind'] == 'shelf':
        if psus: back['psus'] = psus
        fans = len(of(rear, 'fan'))
        if fans: back['fans'] = fans
    else:
        if nics: back['nics']['count'] = nics
        if psus: back['psus']['count'] = psus
        if slots: back['slots'] = slots if t['kind'] == 'server' else len(slots)
        if t['kind'] == 'server':
            back['vga'] = bool(of(rear, 'vga'))
            back['serial'] = bool(of(rear, 'serial'))
    if front and t['kind'] in ('server', 'tower'):
        fr['usb'] = sum(e.get('count', 1) for e in of(front, 'usb'))
        if t['kind'] == 'server':
            fr['vga'] = bool(of(front, 'vga'))
    if bay_els:
        total = sum(e.get('count', 0) for e in bay_els)
        b = fr['bays']
        if len(bay_els) == 1:
            e = bay_els[0]
            b.update({k: e[k] for k in ('cols', 'rows', 'first', 'orientation') if k in e})
        b['count'] = total
    return t


def main():
    if os.path.isdir(ROOT):
        shutil.rmtree(ROOT)
    entries = []
    for t in CATALOG:
        t = apply_fixes({'id': slug(f"{t['vendor']}-{t['model']}"), **t})
        # panels drawn element by element after the vendor drawings (scripts/device-layouts/<id>.json, lib/face)
        lp = os.path.join(LAYOUTS, f"{t['id']}.json")
        if os.path.exists(lp):
            t['layout'] = json.load(open(lp))
            t = reconcile(t, t['layout'])
        folder = os.path.join(ROOT, slug(t['vendor']))
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, f"{t['id']}.json"), 'w') as f:
            json.dump(t, f, ensure_ascii=False, indent=2)
            f.write('\n')
        entries.append((slug(t['vendor']), t['id']))
    lines = ['// Generated by scripts/gen-device-catalog.py — do not edit by hand.']
    for i, (v, tid) in enumerate(entries):
        lines.append(f"import t{i} from './{v}/{tid}.json'")
    lines.append('')
    lines.append(f"export const CATALOG: unknown[] = [{', '.join(f't{i}' for i in range(len(entries)))}]")
    with open(os.path.join(ROOT, 'index.ts'), 'w') as f:
        f.write('\n'.join(lines) + '\n')
    # the hand-made built-in templates (src/devices/templates) take their drawn layout from the same folder
    tdir = os.path.join(os.path.dirname(ROOT), 'templates')
    for f in sorted(os.listdir(tdir)):
        lp = os.path.join(LAYOUTS, f)
        if not f.endswith('.json') or not os.path.exists(lp):
            continue
        t = json.load(open(os.path.join(tdir, f)))
        t['layout'] = json.load(open(lp))
        with open(os.path.join(tdir, f), 'w') as fh:
            json.dump(t, fh, ensure_ascii=False, indent=2)
            fh.write('\n')
    print(len(entries), 'templates')


if __name__ == '__main__':
    main()
