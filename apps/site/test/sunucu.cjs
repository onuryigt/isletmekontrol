'use strict';
/* Gerçek Caddy'yi deploy/Caddyfile ve kurulmuş siteyle yerelde açar. Yalnız yollar, kapılar ve sertifika değişir.
   Caddy PATH'te değilse yolunu CADDY ile verin. */
const fs = require('fs'), os = require('os'), http = require('http'), yol = require('path'), { spawn, execFileSync } = require('child_process');
const DEPO = yol.resolve(__dirname, '../../..'), oku = f => fs.readFileSync(yol.join(DEPO, f), 'utf8');

/* fiyatli: site.cjs içindeki fiyatGoster açıkken; magaza: site.cjs içindeki mağaza adresleri [App Store, Google Play]; metin: yasal metin dosyasını değiştiren işlev; dosya: kopyadaki dosya/ klasörüne görsel koyan işlev. Hepsi deponun kopyasında denenir. */
function kur({ fiyatli = false, metin = null, magaza = null, dosya = null } = {}) {
  const t = fs.mkdtempSync(yol.join(os.tmpdir(), 'site-')); let kaynak = DEPO;
  if (fiyatli || metin || magaza || dosya) {
    const yasal = 'apps/web/src/pages/legal/texts.ts'; kaynak = t + '/kopya';
    fs.cpSync(yol.join(DEPO, 'apps/site'), kaynak + '/apps/site', { recursive: true }); fs.mkdirSync(yol.dirname(`${kaynak}/${yasal}`), { recursive: true });
    fs.writeFileSync(`${kaynak}/${yasal}`, metin ? metin(oku(yasal)) : oku(yasal));
    fs.writeFileSync(kaynak + '/apps/site/site.cjs', degistir(oku('apps/site/site.cjs'), [...(fiyatli ? [['const fiyatGoster = false;', 'const fiyatGoster = true;']] : []), ...(magaza ? [["appStore: ''", `appStore: '${magaza[0]}'`], ["googlePlay: ''", `googlePlay: '${magaza[1]}'`]] : [])]));
  }
  if (dosya) dosya(kaynak + '/apps/site/dosya', fs.copyFileSync);
  execFileSync(process.execPath, [yol.join(kaynak, 'apps/site/kur.cjs'), t + '/site'], { stdio: ['ignore', 'ignore', 'pipe'] });
  fs.mkdirSync(t + '/srv/icons', { recursive: true }); fs.mkdirSync(t + '/srv/assets');
  for (const [f, v] of Object.entries({ 'index.html': 'UYGULAMA', 'robots.txt': 'UYGULAMA', 'sw.js': 'ASIL-SW', 'manifest.webmanifest': '{}', 'icons/icon.svg': '<svg/>', 'assets/a-1.js': 'KOD' })) fs.writeFileSync(`${t}/srv/${f}`, v);
  return t;
}
const degistir = (m, l) => { for (const [a, b] of l) { if (!m.includes(a)) throw Error('Beklenen satır yok: ' + a); m = m.replaceAll(a, b); } return m; };
const bosKapi = () => new Promise(r => { const s = http.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });

/* ayar: MARKETING_SITE, MARKETING_SIGNUP. srv: gerçek web derlemesi verilirse o kullanılır. deneme: önünde deneme kurulumunun kapısı da olur. */
async function ac(t, ayar = {}, { srv = t + '/srv', deneme = false, kapilar = bosKapi, hak = 5 } = {}) {
  const api = http.createServer((q, y) => {
    y.setHeader('content-type', 'application/json');
    y.end(JSON.stringify(q.url === '/billing/plans' ? null : { yol: q.url, ad: q.headers.host }));
  });
  await new Promise(r => api.listen(0, '127.0.0.1', r));
  const kapi = await kapilar(), on = await kapilar(), d = fs.mkdtempSync(t + '/caddy-');
  fs.mkdirSync(d + '/kurallar');
  for (const f of fs.readdirSync(t + '/site/kurallar')) fs.writeFileSync(`${d}/kurallar/${f}`, degistir(fs.readFileSync(`${t}/site/kurallar/${f}`, 'utf8'), [['root * /site', `root * ${t}/site`], ['root /srv', `root ${srv}`]]));
  fs.writeFileSync(d + '/Caddyfile', degistir(oku('deploy/Caddyfile'), [['api:3000', '127.0.0.1:' + api.address().port], ['root * /srv', `root * ${srv}`], ['health_uri /health', ''], ['health_interval 15s', ''],
    ['import "/site/kurallar', `import "${d}/kurallar`], ['email {$ACME_EMAIL}', 'admin off\n\tpersist_config off\n\tauto_https off']]));
  if (deneme) fs.writeFileSync(d + '/deneme', degistir(oku('deploy/roofpos/deneme/web.Caddyfile'), [['/etc/caddy/Caddyfile', d + '/Caddyfile'], ['http://:8080', 'http://:' + on], ['127.0.0.1:80 ', `127.0.0.1:${kapi} `]]));
  const c = spawn(process.env.CADDY || 'caddy', ['run', '--adapter', 'caddyfile', '--config', d + (deneme ? '/deneme' : '/Caddyfile')], { cwd: d, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env,
    SITE_ADDRESS: `http://app.roofpos.com:${kapi}`, STAFF_SITE_ADDRESS: '', EXTRA_SITE_ADDRESSES: ['roofpos.com', 'pos.roofpos.com', 'menu.roofpos.com', 'kasa.example.com'].map(a => `http://${a}:${kapi}`).join(' '),
    TRUSTED_PROXY_ADDRESSES: '', MARKETING_SITE: '', MARKETING_SIGNUP: '', XDG_DATA_HOME: d, XDG_CONFIG_HOME: d, ...ayar } });
  let gunluk = ''; c.stderr.on('data', x => { gunluk = (gunluk + x).slice(-4000); });
  const port = deneme ? on : kapi;
  const al = (u, ad = 'roofpos.com', basliklar = {}) => new Promise((r, h) => http.get({ port, host: '127.0.0.1', path: u, agent: false, headers: { host: ad, ...basliklar } }, y => {
    const p = []; y.on('data', x => p.push(x)); y.on('end', () => r({ kod: y.statusCode, b: y.headers, m: Buffer.concat(p).toString() }));
  }).on('error', h));
  // Kapıyı başka bir program tutuyorsa yanıtı o verir: Caddy'nin kendi satırı beklenir.
  for (let i = 0; !gunluk.includes('serving initial configuration'); i++) {
    if (i > 200 || c.exitCode !== null) {
      c.kill(); api.close();
      if (hak > 1 && gunluk.includes('address already in use')) return ac(t, ayar, { srv, deneme, hak: hak - 1 });
      throw Error('Caddy açılmadı: ' + gunluk);
    }
    await new Promise(r => setTimeout(r, 50));
  }
  return { port, al, kapat: async () => { const b = new Promise(r => c.on('exit', r)); c.kill(); await b; api.close(); } };
}
module.exports = { DEPO, oku, kur, ac, bosKapi };
