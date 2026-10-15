FROM node:20-alpine

WORKDIR /app

# Устанавливаем только prod-deps (никаких devDependencies)
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY server.js ./

# Runs as non-root по-хорошему; но ssh key монтируется как 600 root:root — либо
# перекрыть chown, либо оставить root. Для MVP оставляем root (image небольшой,
# fewer surprises with mounted keys).
EXPOSE 3001

CMD ["node", "server.js"]
