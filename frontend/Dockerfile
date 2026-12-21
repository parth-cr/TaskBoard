# syntax=docker/dockerfile:1

# ---------- Stage 1: build the static React bundle ----------
FROM node:20.18-alpine AS build
WORKDIR /app
# Copy only the manifests first so the dependency layer is cached
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---------- Stage 2: serve with a non-root Nginx ----------
# Final image contains only Nginx + static files (no Node.js, no source code)
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ > /dev/null || exit 1
