FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates libicu72 libxml2 liblz4-1 libzstd1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY deploy/private-rc6/package*.json deploy/private-rc6/
RUN npm ci --no-audit --no-fund
RUN npm ci --prefix deploy/private-rc6 --no-audit --no-fund
COPY apps/api apps/api
COPY apps/web apps/web
COPY scripts/pos-mac.mjs scripts/pos-demo.mjs scripts/
COPY deploy/private-rc6/*.mjs deploy/private-rc6/login.html deploy/private-rc6/
RUN npm run prisma:generate -w apps/api && NODE_OPTIONS=--max-old-space-size=4096 npm run build -w apps/api && VITE_POS_DEMO=1 VITE_PRIVATE_RC6=1 npm run build -w apps/web
RUN chmod -R a+rX apps scripts deploy && install -d -m 700 -o node -g node /app/.kasa && chown -R node:node deploy/private-rc6/node_modules/@embedded-postgres
ENV POS_DEMO=local POS_MAC_DEMO=1 PRIVATE_RC6=1
USER node
CMD ["node","scripts/pos-mac.mjs"]
