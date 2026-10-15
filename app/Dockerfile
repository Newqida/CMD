# =============================================================
# CMD (Command Center) — Next.js 14 multi-stage build
# =============================================================
# Stages:
#   base       — common base image (node:20-alpine + system packages)
#   deps       — npm dependencies (cached layer, invalidated only when package.json changes)
#   builder    — Next.js build + prisma generate -> .next/standalone
#   production — minimal runtime image (~250MB)
#   dev        — local development with hot reload (npm run dev)
#
# Selected with docker compose --target <stage>
# docker-compose.yml uses target: production
# =============================================================

FROM node:20-alpine AS base
WORKDIR /app
# libc6-compat — native module compatibility (e.g. prisma on Alpine)
# openssl             — used by Prisma to generate the client
# ipmitool            — /api/hardware: direct IPMI to the BMC (UDP)
# postgresql16-client — pg_dump for /api/backup/run (version 16 = cc-postgres version)
# ansible-core        — /api/ansible/run — runs playbooks against your hosts. Pulls in python3.
# sshpass             — for playbooks with password auth (not recommended, fallback only)
# bash                — /api/scripts/run: user bash scripts. Alpine ships only sh (busybox).
# iputils             — real ping (SOCK_DGRAM), works without raw sockets when the process is in
#                       net.ipv4.ping_group_range (compose sysctl). The busybox ping of the base image
#                       needs CAP_NET_RAW → a non-root user cannot use it.
RUN apk add --no-cache libc6-compat openssl ipmitool postgresql16-client openssh-client ansible-core sshpass bash iputils

# --- DEPS: dependencies in a separate layer for caching ---
FROM base AS deps
COPY package.json package-lock.json* ./
# npm ci is faster and deterministic — installs exactly what package-lock.json says
RUN npm ci

# --- BUILDER: Next.js standalone build ---
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Generate the Prisma client from schema.prisma (creates node_modules/.prisma/client)
RUN npx prisma generate
# next build with output:'standalone' creates .next/standalone/ with the minimal set of files
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# --- PRODUCTION: minimal runtime ---
FROM base AS production
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV NEXT_TELEMETRY_DISABLED=1

# Deploy metadata — passed from CI as build args. Read by
# /api/deploy/status.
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

# Non-root user for security
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy only what the runtime needs:
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Prisma client + schema (the runtime needs them for database queries)
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
# --chown=nextjs:nodejs is REQUIRED: `prisma db push` at start-up tries to regenerate
# the client (unlinks the old index.js/index.d.ts). Without chown the files are root-only and
# the container running as USER nextjs gets EACCES. It used to fail silently in `|| echo`
# at start-up — just noise in the logs. Symptom: `EACCES: permission denied,
# unlink '/app/node_modules/.prisma/client/index.js'` in docker logs cc-app.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma
# Prisma CLI (v5, pinned) — so `prisma db push` at start-up does not fetch npx@latest
# from the registry. The .bin/prisma symlink is NOT copied: docker would dereference it and the wasm file
# stays in prisma/build/. node is called directly via node_modules/prisma/build/index.js.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/prisma ./node_modules/prisma

# Backup script (called from /api/backup/run and via docker exec by a systemd timer)
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
RUN chmod +x ./scripts/backup.sh

# Ansible playbooks + inventory + config. Read by /api/ansible/{playbooks,run}.
COPY --from=builder --chown=nextjs:nodejs /app/ansible ./ansible

USER nextjs
EXPOSE 3000
# server.js is created by next build with output:'standalone'.
# Before start we run `prisma db push` — an idempotent sync of schema.prisma → database.
# Non-fatal: if the database is temporarily unavailable or push fails, the node server still starts
# so the healthcheck does not hang. Endpoints that use new tables
# return an error until a successful push.
# Prisma 5 has no --skip-generate for `db push` — it does not regenerate
# the client at all (unlike `migrate deploy`), so the flag is not needed.
CMD ["sh", "-c", "node ./node_modules/prisma/build/index.js db push 2>&1 || echo 'prisma db push failed, starting server anyway'; exec node server.js"]

# --- DEV: local development (npm run dev with hot reload) ---
# Used through docker-compose.override.yml locally, never in production
FROM base AS dev
COPY --from=deps /app/node_modules ./node_modules
COPY . .
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
CMD ["npm", "run", "dev"]
