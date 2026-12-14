/**
 * Küçük üretim sunucusu: derlenmiş web (vite build) + aynı kökenden `/api`
 * vekili (önek atılır, gövde akış hâlinde geçer; SSE dahil). Hizmet
 * çalışanı gerçek olsun diye derleme sunulur, geliştirme sunucusu değil.
 *
 *   node server.mjs <webDir> <port> <apiUrl>
 *
 * Bilinmeyen yollar (ör. /satis) index.html'e düşer. /sw.js ve index.html
 * önbelleğe alınmaz; /assets/* uzun süre önbellekli (adlarında özet var).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize } from 'node:path';

const [webDir, portArg, apiUrl] = process.argv.slice(2);
const port = Number(portArg);
const api = new URL(apiUrl);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

function sendFile(res, file, method) {
  const ext = extname(file);
  const headers = { 'Content-Type': TYPES[ext] ?? 'application/octet-stream', 'Content-Length': statSync(file).size };
  if (file.includes(`${join('/', 'assets', '/')}`)) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  else headers['Cache-Control'] = 'no-cache';
  if (file.endsWith('sw.js')) headers['Service-Worker-Allowed'] = '/';
  res.writeHead(200, headers);
  if (method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

function proxy(req, res) {
  const path = req.url.replace(/^\/api(?=\/|$|\?)/, '') || '/';
  const headers = { ...req.headers, host: api.host };
  const up = http.request({ hostname: api.hostname, port: api.port, path, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on('error', (e) => {
    console.error('proxy error', req.method, path, e.message);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'API ulaşılamadı (e2e vekil)' }));
  });
  // İstemci (tarayıcı) bağlantıyı kapatınca yukarı akış da kapanır (SSE).
  res.on('close', () => {
    if (!res.writableFinished) up.destroy();
  });
  req.pipe(up);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return proxy(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end();
  }
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = join(webDir, rel);
  if (file.startsWith(webDir) && existsSync(file) && statSync(file).isFile()) return sendFile(res, file, req.method);
  if (url.pathname.startsWith('/assets/')) {
    res.writeHead(404);
    return res.end();
  }
  return sendFile(res, join(webDir, 'index.html'), req.method);
});
server.keepAliveTimeout = 5_000;
server.listen(port, () => console.log(`web: http://localhost:${port} -> ${webDir}, /api -> ${apiUrl}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)) && setTimeout(() => process.exit(0), 500));
