#!/usr/bin/env bash
# Command Center — установка на новую площадку и повторная настройка.
#
#   ./install.sh            мастер: спрашивает адреса и токены, сам определяет железо и модули (scripts/discover.py),
#                           создаёт .env, site.json, inventory.json,
#                           docker-compose.override.yml, SSH-ключи и запускает контейнеры
#   ./install.sh --check    только проверить готовую площадку (scripts/check-site.py)
#   ./install.sh --no-start подготовить файлы, контейнеры не запускать
#
# Существующие файлы НЕ перезаписываются: .env, site.json и ключи создаются только если их нет.
# Без вопросов (для автоматизации): задайте ответы переменными окружения и CMD_NONINTERACTIVE=1 —
#   PROXMOX_HOST PROXMOX_NODE PROXMOX_TOKEN_ID PROXMOX_TOKEN_SECRET PROMETHEUS_URL ADMIN_USERNAME ADMIN_PASSWORD
#   и по желанию PROXMOX_PORT LOKI_URL ALERTMANAGER_URL NEXTAUTH_URL CMD_PORT
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
ROOT="$PWD"
MODE="${1:-}"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
die()  { printf 'ошибка: %s\n' "$*" >&2; exit 1; }

if [[ "$MODE" == "--check" ]]; then exec python3 scripts/check-site.py; fi

say "1. Проверка окружения"
for c in docker python3 openssl ssh-keygen; do command -v "$c" >/dev/null || die "не найдено: $c"; done
docker compose version >/dev/null 2>&1 || die "нужен плагин docker compose v2"
note "docker, docker compose, python3, openssl — есть"

# ask VAR "вопрос" "значение по умолчанию" [secret]
ask() {
  local var="$1" q="$2" def="${3:-}" secret="${4:-}" val="${!1:-}"
  if [[ -z "$val" ]]; then
    if [[ "${CMD_NONINTERACTIVE:-}" == "1" ]]; then val="$def"
    elif [[ -n "$secret" ]]; then read -r -s -p "  $q: " val; echo
    else read -r -p "  $q${def:+ [$def]}: " val; fi
  fi
  printf -v "$var" '%s' "${val:-$def}"
}

say "2. Секреты и подключения (.env)"
if [[ -e .env ]]; then
  note ".env уже есть — не трогаю"
  set -a; . ./.env; set +a
else
  ask PROXMOX_HOST "Адрес Proxmox (IP или имя)" ""
  ask PROXMOX_PORT "Порт API Proxmox" "8006"
  ask PROXMOX_NODE "Имя узла Proxmox (как в веб-интерфейсе)" ""
  ask PROXMOX_TOKEN_ID "ID токена только для чтения (роль PVEAuditor), вид user@pam!имя" ""
  ask PROXMOX_TOKEN_SECRET "Секрет этого токена" "" secret
  ask PROXMOX_POWER_TOKEN_ID "ID токена для включения/выключения гостей (пусто — без управления питанием)" ""
  [[ -n "$PROXMOX_POWER_TOKEN_ID" ]] && ask PROXMOX_POWER_TOKEN_SECRET "Секрет токена питания" "" secret
  ask ADMIN_USERNAME "Логин администратора CMD" "admin"
  ask ADMIN_PASSWORD "Пароль администратора (пусто — сгенерировать)" "" secret
  ask CMD_PORT "Порт CMD на этой машине" "8080"
  ask NEXTAUTH_URL "Адрес, по которому CMD открывают в браузере" "http://$(hostname -I 2>/dev/null | awk '{print $1}'):${CMD_PORT}"
  [[ -n "$PROXMOX_HOST" && -n "$PROXMOX_NODE" && -n "$PROXMOX_TOKEN_ID" && -n "$PROXMOX_TOKEN_SECRET" ]] || die "адрес, узел и токен Proxmox обязательны"
  GEN_ADMIN=""
  if [[ -z "$ADMIN_PASSWORD" ]]; then ADMIN_PASSWORD="$(openssl rand -base64 18 | tr -d '/+=')"; GEN_ADMIN=1; fi
  PG_PASS="$(openssl rand -hex 24)"
  umask 077
  cat > .env <<EOF
# Создано install.sh $(date +%F). Секреты — не публиковать.
POSTGRES_DB=command_center
POSTGRES_USER=ccuser
POSTGRES_PASSWORD=${PG_PASS}
DATABASE_URL="postgresql://ccuser:${PG_PASS}@postgres:5432/command_center"
NEXTAUTH_SECRET=$(openssl rand -base64 32)
NEXTAUTH_URL=${NEXTAUTH_URL}
PROXMOX_HOST=${PROXMOX_HOST}
PROXMOX_PORT=${PROXMOX_PORT}
PROXMOX_NODE=${PROXMOX_NODE}
PROXMOX_TOKEN_ID=${PROXMOX_TOKEN_ID}
PROXMOX_TOKEN_SECRET=${PROXMOX_TOKEN_SECRET}
PROXMOX_POWER_TOKEN_ID=${PROXMOX_POWER_TOKEN_ID:-}
PROXMOX_POWER_TOKEN_SECRET=${PROXMOX_POWER_TOKEN_SECRET:-}
ADMIN_USERNAME=${ADMIN_USERNAME}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
CMD_SYNC_TOKEN=$(openssl rand -hex 24)
CMD_PORT=${CMD_PORT}
CMD_BACKUP_DIR=./data/backups
CMD_DOCS_DIR=./data/docs
WIKI_FS_WRITABLE=notes
# Веб-терминал: куда разрешён SSH, вид имя:адрес:порт через запятую (пусто — терминал никуда не пускает)
TERMINAL_ALLOWED_HOSTS=
# Необязательное: Cloudflare (вкладка Domain) и ZeroTier (вкладка VPN)
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_ZONE_ID=
ZEROTIER_API_TOKEN=
ZEROTIER_NETWORK_ID=
EOF
  umask 022
  chmod 600 .env
  note ".env создан (права 600)"
  [[ -n "$GEN_ADMIN" ]] && note "пароль администратора сгенерирован — он в .env, строка ADMIN_PASSWORD"
fi

say "3. Каталоги и SSH-ключи"
mkdir -p data/backups data/docs/notes
for k in terminal-keys host-shutdown-key firewall-key; do
  mkdir -p "$k"; chmod 700 "$k"
  if [[ ! -e "$k/id_ed25519" ]]; then
    ssh-keygen -q -t ed25519 -N '' -C "cmd-$k" -f "$k/id_ed25519"
    note "создан ключ $k/id_ed25519"
  fi
done
note "куда положить открытые ключи — см. INSTALL.md, раздел «SSH-ключи»"

say "4. Описание площадки (site.json)"
if [[ -e site.json ]]; then
  note "site.json уже есть — не трогаю"
else
  ask PROMETHEUS_URL "Адрес Prometheus (пусто — пока без него: будут только данные из Proxmox)" ""
  ask LOKI_URL "Адрес Loki (пусто — нет)" ""
  ask ALERTMANAGER_URL "Адрес Alertmanager (пусто — нет)" ""
  # автообнаружение: сервер и его шаблон, порты, полка, свитчи, модули — по Proxmox и Prometheus
  python3 scripts/discover.py --prometheus "$PROMETHEUS_URL" --loki "$LOKI_URL" --alertmanager "$ALERTMANAGER_URL" --write 2>&1 | sed 's/^/  /'
  note "что найдено и чего не хватает — выше; то же самое в CMD на странице «Площадка»"
fi

say "5. Топология из Proxmox (inventory.json)"
if [[ -e inventory.json ]]; then note "inventory.json уже есть — обновить: scripts/audit.sh"
elif scripts/audit.sh >/dev/null 2>&1; then note "inventory.json создан: $(python3 -c "import json;print(len(json.load(open('inventory.json')).get('nodes',[])))") гостей"
else echo '{}' > inventory.json; note "Proxmox не ответил — создан пустой inventory.json; позже запустите scripts/audit.sh"; fi

if [[ ! -e docker-compose.override.yml ]]; then
  cat > docker-compose.override.yml <<EOF
# Создано install.sh: файлы площадки, которые читает cc-app. Свои каталоги для раздела Docs добавляйте сюда же:
#       - /путь/на/машине:/data/wiki/Имя[:ro]
services:
  app:
    volumes:
      - ${ROOT}/inventory.json:/inventory.json:ro
      - ${ROOT}/site.json:/site.json:ro
EOF
  note "docker-compose.override.yml создан"
fi

say "6. Проверка площадки"
python3 scripts/check-site.py || note "есть ошибки — CMD запустится, но часть блоков будет пустой, пока их не исправить"

if [[ "$MODE" == "--no-start" ]]; then say "Файлы готовы. Запуск: docker compose up -d --build"; exit 0; fi

say "7. Сборка и запуск"
docker compose up -d --build
printf '  жду готовности'
for _ in $(seq 1 60); do
  [[ "$(docker inspect -f '{{.State.Health.Status}}' cc-app 2>/dev/null)" == "healthy" ]] && { echo " — готово"; break; }
  printf '.'; sleep 5
done
set -a; . ./.env; set +a
say "CMD: ${NEXTAUTH_URL:-http://localhost:${CMD_PORT:-8080}}   логин: ${ADMIN_USERNAME}   (пароль — в .env)"
note "Дальше: INSTALL.md — сборщики метрик (deploy/), SSH-ключи, Prometheus."
