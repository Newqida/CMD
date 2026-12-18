#!/bin/sh
# cc-docker-proxy — the only road from cc-terminal to the Docker daemon, and it leads to one place: the log
# stream of a container on the list. Nothing else of the Docker API answers.
#
# It replaced tecnativa/docker-socket-proxy, whose switches go by section: CONTAINERS=1 was needed for logs
# and opened GET /containers/<id>/json with it — the full environment of cc-app, every secret it has, to
# the one service that takes WebSockets from browsers. Here a path is either a log of an allowed container
# or a 403.
#
# The list is TERMINAL_ALLOWED_CONTAINERS, the same the terminal checks: written into the configuration
# at start, so a terminal that has been taken over cannot ask for the logs of anything else either.
set -eu

entries=""
for name in $(printf '%s' "${ALLOWED_CONTAINERS:-}" | tr ',' ' '); do
  case "$name" in
    *[!A-Za-z0-9_.-]*) echo "[docker-proxy] skipped a container name with odd characters: $name" >&2 ;;
    *) entries="$entries        $name 1;
" ;;
  esac
done

cat > /tmp/nginx.conf <<CONF
# The socket is root's (root:docker 660) and this container has no other user that could open it.
user root root;
worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;
events { worker_connections 128; }
http {
    access_log off;
    client_body_temp_path /tmp/client;
    proxy_temp_path       /tmp/proxy;
    fastcgi_temp_path     /tmp/fastcgi;
    uwsgi_temp_path       /tmp/uwsgi;
    scgi_temp_path        /tmp/scgi;
    map \$container \$allowed {
        default 0;
$entries    }
    server {
        listen 2375;
        # dockerode asks /containers/<name>/logs; a client that names an API version puts it in front
        location ~ ^/(?:v[0-9.]+/)?containers/(?<container>[A-Za-z0-9_.-]+)/logs\$ {
            limit_except GET { deny all; }
            if (\$allowed = 0) { return 403; }
            # the path Docker gets is built from the name just checked, never the one the client sent: a raw
            # path with encoded dots could be read one way here and another way by the daemon
            proxy_pass http://unix:/var/run/docker.sock:/containers/\$container/logs\$is_args\$args;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            # a followed log is one long answer: no buffering, no timeout that would cut it
            proxy_buffering off;
            proxy_read_timeout 1d;
        }
        location / { return 403; }
    }
}
CONF
echo "[docker-proxy] logs allowed for: $(printf '%s' "${ALLOWED_CONTAINERS:-}" | tr ',' ' ')"
exec nginx -c /tmp/nginx.conf -g 'daemon off;'
