# The private link agents come in through. Nothing of CMD runs here: it is WireGuard and the few tools
# needed to bring it up, so that a hole in the application cannot become a hole in the tunnel.
#
# Debian, like every other image CMD builds (node:24-trixie-slim is Debian trixie): one distribution to
# know, one set of package names, one place to look when something has to be patched. A second set of
# habits is worth least in the one container that is reachable from outside.
FROM debian:trixie-slim

# procps is for sysctl, which the entrypoint uses to keep forwarding off; busybox had it built in.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      wireguard-tools iproute2 iptables procps \
 && rm -rf /var/lib/apt/lists/*

COPY entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh

# The configuration and the keys live in a volume, not in the image: the image is replaceable, the keys
# are not. /etc/wireguard is where wg-quick looks.
VOLUME /etc/wireguard
# peers/ comes from the application's own mount — see docker-compose.yml

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wg show wg0 >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/entrypoint.sh"]
