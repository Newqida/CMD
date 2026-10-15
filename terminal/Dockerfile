FROM node:20-alpine

WORKDIR /app

# Install prod dependencies only (no devDependencies)
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server.js ./

# Should ideally run as non-root, but the ssh key is mounted as 600 root:root — either
# chown it or stay root. For now it stays root (the image is small,
# fewer surprises with mounted keys).
EXPOSE 3001

CMD ["node", "server.js"]
