# Página de producción: build de Vite + Caddy (HTTPS y reparto de rutas, ver Caddyfile).
# Contexto de build: raíz del repo (server/docker-compose.prod.yml). dist/ (motor y .pk3) NO entra en la imagen:
# se monta desde el host (los recursos de Valve nunca van dentro de una imagen).

FROM node:24-alpine AS build
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM caddy:2-alpine
COPY server/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/out/web /srv/web
