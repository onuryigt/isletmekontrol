# API imajı. Bağlam deponun kökü: docker build -f deploy/api.Dockerfile .
# İki hedef:
#   migrate -> migration'ları çalıştırır, uygulama rolünü kurar, çıkar
#   runtime -> API sunucusu (yalnızca çalışma bağımlılıkları)

FROM node:22-bookworm-slim AS base
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# --- derleme ---
FROM base AS build
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root=false --no-audit --no-fund
COPY apps/api apps/api
# Prisma tipleriyle API derlemesi 4 GiB sınırını aşıyor. CI ile aynı üst sınır yalnız Nest derlemesine uygulanır.
RUN npm run prisma:generate -w apps/api && NODE_OPTIONS=--max-old-space-size=8192 npm run build -w apps/api

# --- migration (tek seferlik iş) ---
FROM build AS migrate
WORKDIR /app/apps/api
ENV NODE_ENV=production
USER node
CMD ["sh", "-c", "node scripts/ensure-app-role.js && npm run db:migrate"]

# --- çalışma ---
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root=false --omit=dev --no-audit --no-fund \
  && npm cache clean --force
# Prisma'nın ürettiği istemci ve sorgu motoru derleme aşamasından gelir.
COPY --from=build /app/node_modules/.prisma /app/node_modules/.prisma
COPY --from=build /app/apps/api/dist /app/apps/api/dist
COPY apps/api/prisma /app/apps/api/prisma
# PDF çıktılarının yazı tipi (Inter, OFL; 46. aşama).
COPY apps/api/assets /app/apps/api/assets
# Yerel kasa ajanı: panelden indirilen paket bu klasörden hazırlanır (52. aşama).
COPY apps/kasa-ajani /app/apps/kasa-ajani
# Görev fotoğrafları (birim buraya bağlanır; boş birim bu sahipliği alır).
RUN mkdir -p /data/uploads && chown node:node /data/uploads && chmod 750 /data/uploads
WORKDIR /app/apps/api
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main"]
