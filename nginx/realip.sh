#!/bin/sh
# Writes the trusted reverse proxies for real_ip (nginx/conf.d/app.conf includes the result).
# CMD_TRUSTED_PROXY in .env: addresses or networks separated by spaces — only those may set X-Forwarded-For.
# Default: every private network, which trusts any client inside the LAN; set it to your proxy's address.
set -eu
mkdir -p /etc/nginx/site
out=/etc/nginx/site/realip.conf
: > "$out"
for net in ${CMD_TRUSTED_PROXY:-10.0.0.0/8 172.16.0.0/12 192.168.0.0/16}; do
  case "$net" in
    *[!0-9a-fA-F.:/]*) echo "realip: skipping bad value '$net'" >&2; continue ;;
  esac
  echo "set_real_ip_from $net;" >> "$out"
done
echo "realip: trusting $(grep -c . "$out") proxy entries" >&2
