#!/usr/bin/env python3
"""Device templates and example configs are well formed.

    scripts/check-templates.py        # from the project root

Every template has the fields the app reads, its id matches its file name, it is imported in
app/src/lib/devices.ts (otherwise auto-discovery can never pick it), and the example site refers
only to templates that exist. Run by CI and by scripts/preflight.sh — one copy of the rules, not two.
Exit code 0 — fine, 1 — there is something to fix.
"""
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIELDS = ('id', 'kind', 'vendor', 'model', 'units', 'source')
KINDS = ('server', 'shelf', 'switch')
problems: list[str] = []


def fail(message: str) -> None:
    problems.append(message)


ids: set[str] = set()
files = sorted(glob.glob(os.path.join(ROOT, 'app/src/devices/templates/*.json')))
if not files:
    fail('app/src/devices/templates/: no templates at all')

for path in files:
    name = os.path.relpath(path, ROOT)
    try:
        template = json.load(open(path, encoding='utf-8'))
    except Exception as e:
        fail(f'{name}: not valid JSON — {e}')
        continue
    for field in FIELDS:
        if field not in template:
            fail(f'{name}: missing field {field}')
    if template.get('kind') not in KINDS:
        fail(f"{name}: kind must be one of {', '.join(KINDS)}")
    if not path.endswith('/' + str(template.get('id')) + '.json'):
        fail(f'{name}: id must match the file name')
    if 'id' in template:
        ids.add(template['id'])

# A drawing that covers the mounting ears (layout.ears) keeps them free of what cannot be there: the screws are. The width
# of an ear — app/src/lib/face/auto.ts, EAR_PCT. A lamp, a button or a USB socket on an ear is real (Dell, HPE).
EAR_PCT = (482.6 - 440) / 2 / 482.6 * 100
for path in sorted(glob.glob(os.path.join(ROOT, 'app/src/devices/*/**/*.json'), recursive=True)):
    template = json.load(open(path, encoding='utf-8'))
    layout = template.get('layout') if isinstance(template, dict) else None
    # a tower or a desktop box has no ears, whatever its layout says
    if not layout or template.get('desktop') or template.get('width') or template.get('kind') == 'tower' or layout.get('aspect'):
        continue
    for side in layout.get('ears', []):
        for e in layout.get(side) or []:
            if e.get('type') in ('bays', 'nic', 'sfp', 'fan', 'psu') and (e['x'] < EAR_PCT - 0.1 or e['x'] + e['w'] > 100 - EAR_PCT + 0.1):
                fail(f"{template.get('id')}: {e['type']} at {e['x']}…{e['x'] + e['w']:g} % stands on a mounting ear ({side})")

devices = open(os.path.join(ROOT, 'app/src/lib/devices.ts'), encoding='utf-8').read()
for i in sorted(ids):
    if f'templates/{i}.json' not in devices:
        fail(f'template {i} is not imported in app/src/lib/devices.ts')

for example in ('site.example.json', 'inventory.example.json'):
    try:
        json.load(open(os.path.join(ROOT, example), encoding='utf-8'))
    except Exception as e:
        fail(f'{example}: not valid JSON — {e}')

try:
    site = json.load(open(os.path.join(ROOT, 'site.example.json'), encoding='utf-8'))
except Exception:
    site = {}
for rack in site.get('rack', []):
    if rack.get('template') not in ids:
        fail(f"site.example.json: no template {rack.get('template')}")

for p in problems:
    print(f'  ERROR {p}')
print(f'templates: {len(ids)}, problems: {len(problems)}')
sys.exit(1 if problems else 0)
