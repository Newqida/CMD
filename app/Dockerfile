# =============================================================
# CMD (Command Center) — Next.js 14 multi-stage build
# =============================================================
# Stages:
#   base       — общий базовый образ (node:20-alpine + системные пакеты)
#   deps       — npm зависимости (кеш слой, инвалидируется только при изменении package.json)
#   builder    — компиляция Next.js + prisma generate -> .next/standalone
#   production — минимальный runtime образ (~250MB) для прода
#   dev        — для локальной разработки с hot-reload (npm run dev)
#
# Используется через docker compose --target <stage>
# В docker-compose.yml на проде указан target: production
# =============================================================

FROM node:20-alpine AS base
WORKDIR /app
# libc6-compat — совместимость нативных модулей (например prisma на Alpine)
# openssl             — Prisma использует для генерации клиента
# ipmitool            — /api/hardware: прямой IPMI к iDRAC (<ip>/UDP)
# postgresql16-client — pg_dump для /api/backup/run (версия 16 = cc-postgres version)
# ansible-core        — /api/ansible/run — запуск playbooks против своих хостов. Тянет python3.
# sshpass             — для playbooks с password-based auth (не рекомендуется, но для fallback)
# bash                — /api/scripts/run: юзерские bash-скрипты. Alpine по умолчанию только sh (busybox).
# iputils             — real ping (SOCK_DGRAM), работает без raw sockets если процесс в
#                       net.ipv4.ping_group_range (compose sysctl). Busybox ping из base-image
#                       требует CAP_NET_RAW → non-root user не может.
RUN apk add --no-cache libc6-compat openssl ipmitool postgresql16-client openssh-client ansible-core sshpass bash iputils

# --- DEPS: установка зависимостей в отдельном слое для кеширования ---
FROM base AS deps
COPY package.json package-lock.json* ./
# npm ci быстрее и deterministic — ставит ровно то что в package-lock.json
RUN npm ci

# --- BUILDER: сборка Next.js в standalone режим ---
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Генерация Prisma client из schema.prisma (создаёт node_modules/.prisma/client)
RUN npx prisma generate
# next build с output:'standalone' создаёт .next/standalone/ с минимальным набором файлов
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# --- PRODUCTION: минимальный runtime ---
FROM base AS production
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV NEXT_TELEMETRY_DISABLED=1

# Deploy metadata — passed from CI as build args. Читается через
# /api/deploy/status для DeployStatusPill на Dashboard.
ARG DEPLOY_SHA=""
ARG DEPLOY_BRANCH=""
ARG DEPLOY_MESSAGE=""
ARG DEPLOY_AUTHOR=""
ARG DEPLOY_TS=""
ENV DEPLOY_SHA=$DEPLOY_SHA
ENV DEPLOY_BRANCH=$DEPLOY_BRANCH
ENV DEPLOY_MESSAGE=$DEPLOY_MESSAGE
ENV DEPLOY_AUTHOR=$DEPLOY_AUTHOR
ENV DEPLOY_TS=$DEPLOY_TS

# Создаём non-root user для безопасности
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Копируем только то что нужно для рантайма:
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Prisma client + schema (нужны рантайму для запросов к БД)
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
# --chown=nextjs:nodejs НУЖЕН: `prisma db push` при старте пытается перегенерить
# client (unlink старых index.js/index.d.ts). Без chown файлы root-only и
# контейнер под USER nextjs получает EACCES. Раньше падало тихо в `|| echo`
# на старте — только шум в логах. Симптом: `EACCES: permission denied,
# unlink '/app/node_modules/.prisma/client/index.js'` в docker logs cc-app.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma
# Prisma CLI (v5, пиннутая) — чтобы `prisma db push` на старте не тянул npx@latest
# из реестра. Симлинк .bin/prisma НЕ копируем: docker разыменует его и wasm-файл
# останется в prisma/build/. Вызываем node напрямую через node_modules/prisma/build/index.js.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/prisma ./node_modules/prisma

# Backup скрипт (вызывается из /api/backup/run и через docker exec systemd-таймером)
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
RUN chmod +x ./scripts/backup.sh

# Ansible playbooks + inventory + config. Читается /api/ansible/{playbooks,run}.
COPY --from=builder --chown=nextjs:nodejs /app/ansible ./ansible

USER nextjs
EXPOSE 3000
# server.js создаётся next build при output:'standalone'.
# Перед стартом делаем `prisma db push` — idempotent-sync schema.prisma → БД.
# Non-fatal: если БД временно недоступна или push фейлит, всё равно запускаем
# node server, чтобы healthcheck не завис. Endpoints использующие новые таблицы
# вернут ошибку до успешного push.
# Prisma 5 не имеет флага --skip-generate у `db push` — он вообще не регенерирует
# клиент (в отличие от `migrate deploy`), так что параметр не нужен.
CMD ["sh", "-c", "node ./node_modules/prisma/build/index.js db push 2>&1 || echo 'prisma db push failed, starting server anyway'; exec node server.js"]

# --- DEV: для локальной разработки (npm run dev с hot-reload) ---
# Используется через docker-compose.override.yml локально, на проде не активируется
FROM base AS dev
COPY --from=deps /app/node_modules ./node_modules
COPY . .
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
CMD ["npm", "run", "dev"]
