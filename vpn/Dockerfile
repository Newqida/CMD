# The private link agents come in through. Nothing of CMD runs here: it is WireGuard and the few tools
# needed to bring it up, so that a hole in the application cannot become a hole in the tunnel.
FROM alpine:3.21

RUN apk add --no-cache wireguard-tools iptables iproute2 bash

COPY entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh

# The configuration and the keys live in a volume, not in the image: the image is replaceable, the keys
# are not. /etc/wireguard is where wg-quick looks.
VOLUME /etc/wireguard
# peers/ comes from the application's own mount — see docker-compose.yml

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wg show wg0 >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/entrypoint.sh"]
