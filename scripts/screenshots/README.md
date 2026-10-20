# Theme screenshots

`shoot.mjs` signs in and takes screenshots of the main pages in every theme (Main, Graphite, Japan), light and dark,
desktop (1440×900) and phone (390×844) — a quick visual check after UI changes.

```bash
set -a; . /root/.config/cmd-smoke.env; set +a
docker run --rm --network host -v "$PWD/scripts/screenshots:/s" -e BASE=http://127.0.0.1:28808 \
  -e SMOKE_USER -e SMOKE_PASSWORD -e OUT_DIR=/s/out mcr.microsoft.com/playwright:v1.56.1-noble \
  sh -c "cd /s && npm i --no-save playwright@1.56.1 >/dev/null && node shoot.mjs"
```

Narrow it with `PAGES=/,/network`, `THEMES=graphite`, `MODES=light`, `SIZES=phone`. The files land in `out/` (not in git).
