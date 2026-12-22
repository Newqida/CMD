FROM node:24-trixie-slim

WORKDIR /app

# Install prod dependencies only (no devDependencies)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY server.js console.js telnet.js ./

# Runs as uid 1001 — the owner of the mounted terminal-keys folder (install.sh chowns it).
# Access to the docker socket for the log stream comes from group_add: DOCKER_GID in compose.
RUN groupadd --system --gid 1001 term && \
    useradd --system --uid 1001 --gid term --no-create-home term
USER term

EXPOSE 3001

CMD ["node", "server.js"]
