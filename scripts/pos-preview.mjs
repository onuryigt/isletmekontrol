// İzole deneme kasası. Üretim sunucusuna veya genel ağa bağlamayın.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

if (process.env.NODE_ENV === 'production' || !process.argv[2]) {
  throw new Error('Yerel test hesabının JSON dosyasını belirtin.');
}
const { deviceToken, pin } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (!/^ipt_[\w.-]+$/.test(deviceToken)) throw new Error('Deneme terminali anahtarı geçersiz.');
const mac = process.env.POS_MAC_DEMO === '1';
const firma = mac && process.env.POS_FIRMA_DEMO === '1';
const hosted = mac && !firma && process.argv.includes('--private-preview') && !!process.env.CODEX_PREVIEW_HOST;
const host = mac && !hosted ? undefined : process.env.CODEX_PREVIEW_HOST;
process.env.API_URL = firma ? 'http://127.0.0.1:35191' : mac ? 'http://127.0.0.1:34191' : 'http://127.0.0.1:3101';
process.chdir(fileURLToPath(new URL('../apps/web/', import.meta.url)));
await preview({
  preview: {
    host: host ? '0.0.0.0' : '127.0.0.1',
    port: firma ? 35190 : mac && !hosted ? 34190 : 3000,
    strictPort: true,
    allowedHosts: host ? [host] : [],
  },
  plugins: [{
    name: 'pos-deneme',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (mac && !hosted) {
          const { host, origin } = req.headers;
          const local = firma ? '127.0.0.1:35190' : '127.0.0.1:34190';
          if (host !== local || (origin && origin !== 'http://' + local)) {
            res.statusCode = 403;
            return res.end();
          }
          res.setHeader('X-Frame-Options', 'DENY');
          if (firma && req.url?.split('?')[0] === '/') return next();
        }
        if (req.method !== 'GET' || !['/', '/deneme'].includes(req.url?.split('?')[0])) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.end(`<!doctype html><html lang="tr"><meta charset="utf-8">
          <title>Deneme kasası</title><body>Deneme kasası açılıyor…
          <script>
            try {
              const key = "ik.pos.terminal";
              if (localStorage.getItem(key) !== ${JSON.stringify(deviceToken)}) {
                localStorage.removeItem("ik.pos.session");
                localStorage.setItem(key, ${JSON.stringify(deviceToken)});
              }
              ${hosted && /^\d{4}$/.test(pin) ? 'sessionStorage.setItem("ik.demo.pin", "' + pin + '");' : ''}
              location.replace("/satis");
            } catch {
              document.body.textContent = "Kasayı açmak için bu sitede yerel depolamaya izin verin.";
            }
          </script></body></html>`);
      });
    },
  }],
});
