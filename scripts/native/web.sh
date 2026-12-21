#!/usr/bin/env bash
# nginx for a native install: the same configuration the container serves, pointed at 127.0.0.1.
#
# The system's own nginx.conf is left exactly as it is. Everything CMD needs goes into conf.d, which every
# distribution's nginx already includes — so a machine that also serves something else keeps serving it.
set -euo pipefail

HOME_DIR="${1:?where CMD lives}"
SUDO="${SUDO:-}"

cd "$HOME_DIR"
set -a; . ./.env; set +a

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die()  { printf 'error: %s\n' "$*" >&2; exit 1; }

say "7i. Web server"

# 1. The site itself, generated from the repository's configuration.
bash scripts/native/nginx.sh "$HOME_DIR" "${CMD_PORT:-48000}" "${CMD_AGENT_PORT:-48100}" "$HOME_DIR/data/agent-ca" \
  > /tmp/cmd-nginx.conf.$$
$SUDO install -m 644 /tmp/cmd-nginx.conf.$$ /etc/nginx/conf.d/cmd.conf
rm -f /tmp/cmd-nginx.conf.$$
note "/etc/nginx/conf.d/cmd.conf — port ${CMD_PORT:-48000}"

# 2. Which proxies may set X-Forwarded-For, and the agents' TLS listener. Both are the scripts the
# container runs at start; here they run once, with the paths of this machine.
$SUDO mkdir -p /etc/nginx/site
$SUDO env CMD_TRUSTED_PROXY="${CMD_TRUSTED_PROXY:-}" sh nginx/realip.sh
$SUDO env CMD_AGENT_CA_DIR="$HOME_DIR/data/agent-ca" \
          CMD_NGINX_OUT_DIR=/etc/nginx/conf.d \
          CMD_AGENT_TLS_PORT="${CMD_AGENT_PORT:-48100}" \
          sh nginx/agents.sh

# HTTPS of the site: nginx/web.sh turns the certificate the application made into a listener. The application was
# started a moment ago and makes it before anything else. Later changes — a renewal, an uploaded certificate —
# are watched by systemd here, where the container's script does its own watching.
for _ in $(seq 1 60); do $SUDO test -s data/web-tls/live/hub.pem && break; sleep 1; done
cat > /tmp/cmd-web-tls.$$ <<UNIT
# Written by scripts/native/web.sh
[Unit]
Description=CMD — nginx takes the site's new certificate
[Service]
Type=oneshot
Environment=CMD_WEB_TLS_LIVE=$HOME_DIR/data/web-tls/live
Environment=CMD_NGINX_APP_CONF=/etc/nginx/conf.d/cmd.conf
Environment=CMD_NGINX_OWN_CONF=/etc/nginx/conf.d/cmd-own.conf
Environment=CMD_HTTPS_LISTEN=${CMD_HTTPS_PORT:-48443}
Environment=CMD_HTTPS_PORT=${CMD_HTTPS_PORT:-48443}
Environment=NEXTAUTH_URL=${NEXTAUTH_URL:-}
ExecStart=/bin/sh $HOME_DIR/nginx/web.sh --once
ExecStartPost=-/bin/systemctl reload nginx
UNIT
cat > /tmp/cmd-web-tls-path.$$ <<UNIT
# Written by scripts/native/web.sh
[Unit]
Description=CMD — watches the site's certificate
[Path]
PathChanged=$HOME_DIR/data/web-tls/live
[Install]
WantedBy=multi-user.target
UNIT
$SUDO install -m 644 /tmp/cmd-web-tls.$$ /etc/systemd/system/cmd-web-tls.service
$SUDO install -m 644 /tmp/cmd-web-tls-path.$$ /etc/systemd/system/cmd-web-tls.path
rm -f /tmp/cmd-web-tls.$$ /tmp/cmd-web-tls-path.$$
$SUDO systemctl daemon-reload
$SUDO systemctl start cmd-web-tls.service || note "HTTPS could not be set up: journalctl -u cmd-web-tls -n 20"
$SUDO systemctl enable --now cmd-web-tls.path >/dev/null 2>&1 || true

# 3. nginx reads the static files of the build directly, so it needs the path open to it. Dropping the
# whole tree's mode would be the lazy way; only the folders on the way to it are opened.
$SUDO chmod o+x "$HOME_DIR" "$HOME_DIR/runtime" "$HOME_DIR/runtime/app" 2>/dev/null || true

$SUDO nginx -t >/dev/null 2>&1 || { $SUDO nginx -t; die "nginx refused the configuration — the lines above say why"; }
$SUDO systemctl enable nginx >/dev/null 2>&1 || true
$SUDO systemctl reload nginx 2>/dev/null || $SUDO systemctl restart nginx \
  || die "nginx would not start — 'systemctl status nginx' says why"
note "nginx: reloaded"
