# =============================================================
# CMD (Command Center) — Next.js 16 multi-stage build
# =============================================================
# Stages:
#   base       — common base image (node:24-trixie-slim + system packages)
#   deps       — npm dependencies (cached layer, invalidated only when package.json changes)
#   builder    — Next.js build + prisma generate -> .next/standalone
#   production — minimal runtime image (~250MB)
#   dev        — local development with hot reload (npm run dev)
#
# Selected with docker compose --target <stage>
# docker-compose.yml uses target: production
# =============================================================

FROM node:24-trixie-slim AS base
WORKDIR /app
# Debian (glibc) rather than Alpine (musl): Prisma and other native modules run without compat shims,
# and image scanners track Debian advisories well.
# openssl           — used by Prisma (engine selection and client generation)
# postgresql-client — pg_dump for /api/backup/run (17 in trixie; dumps the 16 server of cc-postgres)
# openssh-client    — ssh to the Proxmox host and the gateway (fixed forced commands)
# Scripts and Ansible (ansible-core, ipmitool, sshpass) live in the cc-runner image, see runner/.
# iputils-ping      — real ping (SOCK_DGRAM), works without raw sockets when the process is in
#                     net.ipv4.ping_group_range (compose sysctl), so a non-root user can use it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl postgresql-client \
      openssh-client iputils-ping \
 && rm -rf /var/lib/apt/lists/*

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
# uid 1001 owns the mounted SSH key folders (install.sh); a home dir is needed for ~/.ansible.
RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs --create-home nextjs

# Copy only what the runtime needs:
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Prisma client + schema (the runtime needs them for database queries)
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
# --chown=nextjs:nodejs is REQUIRED: prisma at start-up (scripts/db-migrate.sh) may regenerate
# the client (unlinks the old index.js/index.d.ts). Without chown the files are root-only and
# the container running as USER nextjs gets EACCES. It used to fail silently in `|| echo`
# at start-up — just noise in the logs. Symptom: `EACCES: permission denied,
# unlink '/app/node_modules/.prisma/client/index.js'` in docker logs cc-app.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma
# Prisma CLI (v5, pinned) — so the start-time migration does not fetch npx@latest
# from the registry. The .bin/prisma symlink is NOT copied: docker would dereference it and the wasm file
# stays in prisma/build/. node is called directly via node_modules/prisma/build/index.js.
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/prisma ./node_modules/prisma

# Backup script (called from /api/backup/run and via docker exec by a systemd timer) and the start-time migration
COPY --from=builder --chown=nextjs:nodejs /app/scripts ./scripts
RUN chmod +x ./scripts/backup.sh ./scripts/db-migrate.sh

# Ansible playbooks: the app only lists them (/api/ansible/playbooks); cc-runner runs them.
COPY --from=builder --chown=nextjs:nodejs /app/ansible ./ansible

USER nextjs
EXPOSE 3000
# server.js is created by next build with output:'standalone'.
# Before start the database schema is brought up to date: scripts/db-migrate.sh runs `prisma migrate deploy`
# (and adopts a database created by the old `prisma db push` once).
# Non-fatal: if the database is temporarily unavailable or the migration fails, the node server still starts
# so the healthcheck does not hang; a marker file makes /api/health report "degraded" (schema: migrate_failed).
CMD ["sh", "-c", "rm -f /tmp/cmd-db-migrate.failed; ./scripts/db-migrate.sh || { echo 'database migration failed, starting server anyway'; touch /tmp/cmd-db-migrate.failed; }; exec node server.js"]

# --- DEV: local development (npm run dev with hot reload) ---
# Used through docker-compose.override.yml locally, never in production
FROM base AS dev
COPY --from=deps /app/node_modules ./node_modules
COPY . .
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
CMD ["npm", "run", "dev"]
