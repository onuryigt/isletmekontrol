// Bu Mac'teki işletmenin tek adresi: web dosyaları ve /api. Yalnız bu bilgisayardan açılır.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

import { gunlukSonu, postalar, postaSayfasi } from './posta.mjs';

const TUR = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg',
};
const yazi = (v) => JSON.stringify(v).replaceAll('<', '\\u003c');

/** Tarayıcı deposunu hazırlayıp hedef sayfaya geçen küçük sayfa. */
const gecis = (betik, hedef) => `<!doctype html><html lang="tr"><meta charset="utf-8"><title>Roof POS</title><body>Açılıyor…
<script>${betik};location.replace(${yazi(hedef)});</script></body></html>`;

/**
 * @param {{ kok: string, port: number, apiPort: number, hesap: { deviceToken: string, pin: string, accountId: string, email: string, password: string } | null, bos: { kimlik: string, gunluk: string } | null }} o
 */
export function kapi({ kok, port, apiPort, hesap, bos }) {
  const yerel = `127.0.0.1:${port}`;
  const dosya = (yol) => {
    let ad;
    try { ad = normalize(decodeURIComponent(yol)); } catch { return null; }
    if (ad.includes('\0')) return null;
    const tam = join(kok, ad);
    if (!tam.startsWith(kok + sep)) return null;
    try { const s = statSync(tam); return s.isFile() ? { tam, boy: s.size } : null; } catch { return null; }
  };
  const vekil = (req, res) => {
    const headers = { ...req.headers, host: `127.0.0.1:${apiPort}` };
    delete headers.connection;
    const giden = request({ host: '127.0.0.1', port: apiPort, method: req.method, path: req.url.slice(4) || '/', headers }, (gelen) => {
      res.writeHead(gelen.statusCode, gelen.headers);
      gelen.on('error', () => res.destroy()).pipe(res);
    });
    giden.on('error', () => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"message":"Deneme sunucusu yanıt vermiyor."}');
    });
    res.on('close', () => giden.destroy());
    req.pipe(giden);
  };
  /** Yeni hesapta modüller kapalı gelir; kasayı denemeye gelen kişi kurulum asistanını hiç görmez. Kayıtla birlikte açılır. */
  const kayit = async (req, res) => {
    const parca = [];
    let boy = 0;
    for await (const p of req) { if ((boy += p.length) > 100_000) return res.writeHead(413).end(); parca.push(p); }
    const kok = `http://127.0.0.1:${apiPort}`;
    const r = await fetch(kok + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: Buffer.concat(parca), signal: AbortSignal.timeout(30_000) });
    const metin = await r.text();
    if (r.ok) {
      const { accessToken, account } = JSON.parse(metin);
      for (const m of ['SALES', 'POS', 'AI'])
        await fetch(`${kok}/modules/${m}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}`, 'X-Account-Id': account.id }, body: '{"enabled":true}', signal: AbortSignal.timeout(10_000) })
          // Açılmayan modül Ayarlar › Modüller'den elle açılabilir; kayıt bundan düşmez.
          .then((y) => y.arrayBuffer(), () => {});
    }
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' }).end(metin);
  };
  const panel = async (res) => {
    const r = await fetch(`http://127.0.0.1:${apiPort}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ email: hesap.email, password: hesap.password }),
    });
    const govde = await r.json().catch(() => null);
    if (!r.ok || !govde?.accessToken) return gecis('', '/giris');
    return gecis(`localStorage.setItem('ik.token',${yazi(govde.accessToken)});localStorage.setItem('ik.account',${yazi(hesap.accountId)})`, '/panel/satis-ekrani');
  };

  // Boş işletme sıfırlandıysa önceki oturum ve kasa anahtarı tarayıcı deposunda kalmasın.
  const temizle = bos && `if(localStorage.getItem('mac.kurulum')!==${yazi(bos.kimlik)}){localStorage.clear();sessionStorage.clear();localStorage.setItem('mac.kurulum',${yazi(bos.kimlik)})}`;
  const bosSayfa = {
    '/': () => gecis(temizle, '/satis'),
    '/kurulum-kasa': () => gecis(temizle, '/satis'),
    '/kurulum-panel': () => gecis(temizle + `;if(!localStorage.getItem('ik.token')){location.replace('/kayit');throw 0}`, '/panel'),
    '/gelen-kutusu': () => postaSayfasi(postalar(gunlukSonu(bos.gunluk)), `http://${yerel}`),
  };

  return createServer(async (req, res) => {
    const { host, origin } = req.headers;
    // Başka bir site bu adresi kendi adıyla açamasın (DNS yeniden bağlama).
    if (host !== yerel || (origin && origin !== `http://${yerel}`)) return res.writeHead(403).end();
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const yol = req.url.split('?')[0];
    if (bos && yol === '/api/auth/signup' && req.method === 'POST')
      return kayit(req, res).catch(() => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"message":"Yerel sunucu yanıt vermiyor."}'); });
    if (yol === '/api' || yol.startsWith('/api/')) return vekil(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    const ozel = bos ? Object.hasOwn(bosSayfa, yol) : ['/', '/deneme', '/deneme-panel'].includes(yol);
    if (ozel) {
      // Bu sayfalar anahtar ya da kod taşır; yalnız uygulamanın kendisi ya da adres çubuğu açabilir.
      if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return res.writeHead(403).end();
      let sayfa;
      try {
        sayfa = bos ? bosSayfa[yol]() : yol === '/deneme-panel' ? await panel(res) : gecis(
          `if(localStorage.getItem('ik.pos.terminal')!==${yazi(hesap.deviceToken)}){localStorage.removeItem('ik.pos.session');localStorage.setItem('ik.pos.terminal',${yazi(hesap.deviceToken)})}` +
          `sessionStorage.setItem('ik.demo.pin',${yazi(hesap.pin)})`, '/satis');
      } catch { sayfa = gecis('', '/giris'); }
      return res.writeHead(200, { 'Content-Type': TUR['.html'], 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end(sayfa);
    }
    const d = dosya(yol);
    if (!d && extname(yol)) return res.writeHead(404).end();
    if (!d) return res.writeHead(200, { 'Content-Type': TUR['.html'], 'Cache-Control': 'no-cache' }).end(readFileSync(join(kok, 'index.html')));
    res.writeHead(200, {
      'Content-Type': TUR[extname(d.tam)] ?? 'application/octet-stream', 'Content-Length': d.boy,
      'Cache-Control': yol.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(d.tam).on('error', () => res.destroy()).pipe(res);
  });
}
