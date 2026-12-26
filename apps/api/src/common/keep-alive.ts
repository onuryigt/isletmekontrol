import type { Server } from 'node:http';

/** Caddy'nin boştaki arka uç bağlantısını tuttuğu süre (varsayılan 2 dk; deploy/Caddyfile değiştirmez). */
export const PROXY_IDLE_MS = 120_000;
export const KEEP_ALIVE_MS = PROXY_IDLE_MS + 15_000;

/**
 * Boştaki bağlantıyı önce vekil kapatmalı. API önce kapatırsa vekilin aynı anda
 * o bağlantıdan yolladığı istek düşer ve kullanıcı 502 görür.
 */
export function keepConnections<T extends Server>(server: T): T {
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = KEEP_ALIVE_MS + 5_000;
  // Kapanış başladıktan sonra biten isteğin bağlantısı uzun süreyi beklemesin.
  server.on('request', (_req, res) => res.once('close', () => {
    if (!server.listening) setImmediate(() => server.closeIdleConnections());
  }));
  return server;
}
