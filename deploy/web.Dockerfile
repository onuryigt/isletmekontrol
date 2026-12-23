# Web arayüzü + ters vekil (Caddy, otomatik HTTPS).
# Bağlam deponun kökü: docker build -f deploy/web.Dockerfile .

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/web --include-workspace-root=false --no-audit --no-fund
COPY apps/web apps/web
# API aynı alan adında /api altında: VITE_API_URL boş kalır.
RUN npm run build -w apps/web
# roofpos.com'un tanıtım sitesi: her imajda bulunur, MARKETING_SITE=acik olmadıkça gösterilmez.
COPY apps/site apps/site
RUN node apps/site/kur.cjs /app/site

FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
COPY --from=build /app/site /site
