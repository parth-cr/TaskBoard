# syntax=docker/dockerfile:1

# ---------- Stage 1: install production dependencies ----------
FROM node:20.18-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# npm ci = reproducible install from the lockfile; skip dev dependencies
RUN npm ci --omit=dev && npm cache clean --force

# ---------- Stage 2: minimal runtime image ----------
FROM node:20.18-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

# Run as the unprivileged "node" user that ships with the official image
USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health > /dev/null || exit 1

CMD ["node", "src/server.js"]
