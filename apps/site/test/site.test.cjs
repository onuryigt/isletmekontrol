'use strict';
/* node --test apps/site/test/site.test.cjs   (CADDY=... ile gerçek Caddy) */
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), vm = require('vm');
const http = require('http');
const { oku, kur, ac, bosKapi } = require('./sunucu.cjs'), S = require('../site.cjs');
const sayfalar = [...fs.readdirSync(__dirname + '/../kaynak').filter(f => /\.html$/.test(f)).map(f => f.slice(0, -5)).filter(a => a !== '404' && a !== 'index'), 'kullanim-kosullari', 'kvkk'];
const KAYIT = /app\.roofpos\.com\/kayit/;
let t, eski, yeni, kapali;
before(async () => { t = kur(); eski = await ac(t); yeni = await ac(t, { MARKETING_SITE: 'acik' }); kapali = await ac(t, { MARKETING_SITE: 'acik', MARKETING_SIGNUP: 'kapali' }, { deneme: true }); });
after(async () => { for (const s of [eski, yeni, kapali]) await s?.kapat(); if (t) fs.rmSync(t, { recursive: true }); });

/* apps/web rotalarının ilk parçası: /menu/:slug → /menu */
const rotalar = () => new Set(['routes.tsx', 'pages/pos/routes.tsx', 'pages/pos/pos6Routes.tsx'].flatMap(f => [...oku('apps/web/src/' + f).matchAll(/<Route\b[^>]*?\bpath="(\/[^/:*"]*)/g)].map(x => x[1])));
const eskiTanitim = () => [...oku('apps/web/src/pages/site/LandingPage.tsx').match(/sitePages = \{([\s\S]*?)\}/)[1].matchAll(/'(\/[\w-]+)'/g)].map(x => x[1]);

test('anahtar kapalıyken ya da yanlış yazılınca ana adres bugünkü gibidir', async () => {
  // Boşluklu değer de sunucuyu durdurmamalı: aynı sunucu bütün adresleri verir.
  for (const ayar of [{}, { MARKETING_SITE: 'açık' }, { MARKETING_SITE: 'acik ', MARKETING_SIGNUP: 'kapali' }, { MARKETING_SITE: 'acik evet' }]) {
    const s = await ac(t, ayar);
    try {
      for (const u of ['/', '/fiyatlar', '/kafe', '/olmayan', '/urunler', '/kvkk', '/giris', '/index.html']) { const y = await s.al(u); assert.deepEqual([y.kod, y.m, y.b['content-security-policy']], [200, 'UYGULAMA', undefined], u); }
      assert.equal((await s.al('/sw.js')).m, 'ASIL-SW');
      assert.match((await s.al('/sitemap.xml')).m, /roofpos\.com\/fiyatlar/);
    } finally { await s.kapat(); }
  }
});

test('seçilen kapıyı bu arada başka program aldıysa sunucu yeni kapıyla açılır', async () => {
  const dolu = http.createServer((q, y) => y.end()); await new Promise(r => dolu.listen(0, r));
  const { port } = dolu.address(); let s;
  try { s = await ac(t, {}, { kapilar: async () => port }); assert.notEqual(s.port, port); assert.equal((await s.al('/')).m, 'UYGULAMA'); }
  finally { await s?.kapat(); await new Promise(r => dolu.close(r)); }
});

const ayikla = y => { const b = { ...y.b }; delete b.date; return [y.kod, y.m.replace(/:\d+"/, '"'), b]; };
test('anahtar öteki adreslerde hiçbir yanıtı değiştirmez', async () => {
  for (const ad of ['app.roofpos.com', 'pos.roofpos.com', 'menu.roofpos.com', 'kasa.example.com']) for (const u of ['/', '/kafe', '/urunler', '/kafe.html', '/varlik/x/stil.css', '/kasa/index.html', '/sw.js', '/robots.txt', '/sitemap.xml', '/runtime-config.js', '/satis', '/api/health', '/icons/icon.svg'])
    assert.deepEqual(ayikla(await yeni.al(u, ad)), ayikla(await eski.al(u, ad)), ad + u);
});

test('uygulamanın yolları listede ve iki konumda da uygulamayı açar', async () => {
  const tanitim = new Set(['/', '/ek-moduller', '/fiyatlar']);
  assert.deepEqual([...rotalar()].filter(x => !tanitim.has(x)).concat('/yonetim').sort(), [...S.uygulama].sort());
  const derin = S.uygulama.flatMap(x => [x, x + '/', x + '/abc?token=1']).concat('/menu/kiyi-kahve', '/numarator/k1', '/mutabakat/t1', '/itiraz/t1', '/uye?kod=1', '/sadakat/katil?s=1', '/baglan/yapay-zeka?x=1', '/siparis-takip?t=1');
  for (const u of derin) for (const s of [eski, yeni, kapali]) { const y = await s.al(u); assert.deepEqual([y.kod, y.m], [200, 'UYGULAMA'], u); }
  for (const u of ['/index.html', '/manifest.webmanifest', '/icons/icon.svg', '/assets/a-1.js', '/assets/yok.js', '/runtime-config.js', '/api/v1/me', '/.well-known/oauth-protected-resource'])
    assert.deepEqual(ayikla(await yeni.al(u)), ayikla(await eski.al(u)), u);
  // Dış nginx'in uygulamaya gönderdiği yollarla çakışan sayfa olmasın.
  const dis = new RegExp(oku('deploy/roofpos/nginx/ana-adres.conf').match(/location ~\* (\^\/\(giris[^ ]*) /)[1].replace('\\z', '$'), 'i');
  for (const a of sayfalar) assert.ok(!dis.test('/' + a) && !S.uygulama.includes('/' + a), a);
});

test('eski adresler ve .html adresleri yeni sayfaya gider', async () => {
  const { kalan } = S;
  assert.deepEqual([...eskiTanitim(), '/ek-moduller', '/fiyatlar'].filter(x => !kalan.includes(x)).sort(), Object.keys(S.eski).sort());
  for (const [e, y] of Object.entries(S.eski)) {
    for (const u of [e, e + '/']) { const r = await yeni.al(u); assert.deepEqual([r.kod, r.b.location], [302, y], u); }
    assert.equal((await yeni.al(y.split('#')[0])).kod, 200, y);
    if (!y.includes('?')) assert.equal((await yeni.al(e + '?utm_source=a&b=1')).b.location, y.replace(/(#.*)?$/, '?utm_source=a&b=1$1'));
  }
  for (const a of sayfalar) for (const u of [`/${a}.html`, `/${a}/`]) { const r = await yeni.al(u); assert.deepEqual([r.kod, r.b.location], [302, '/' + a], u); }
  for (const u of ['/kafe.html', '/kafe/']) assert.equal((await yeni.al(u + '?utm_source=a&b=1')).b.location, '/kafe?utm_source=a&b=1', u);
  // Uygulama adreste büyük küçük harf ayırmıyordu; aynı adreste kalan eski sayfalar da öyle açılmalı.
  for (const a of kalan) for (const u of [a.toUpperCase(), a[0] + a[1].toUpperCase() + a.slice(2)]) { const r = await yeni.al(u + '?x=1'); assert.deepEqual([r.kod, r.b.location], [302, a + '?x=1'], u); }
});

test('her sayfa açılır; başlığı, adresi ve güvenlik başlıkları doğrudur', async () => {
  const baslik = new Set(), aciklama = new Set();
  for (const a of ['', ...sayfalar]) {
    const { kod, b, m } = await yeni.al('/' + a), al = r => m.match(r)?.[1];
    assert.equal(kod, 200, a); assert.match(b['content-type'], /^text\/html/); assert.equal(b['cache-control'], 'no-cache'); assert.ok(b.etag);
    assert.match(b['content-security-policy'], /script-src 'self';.*frame-ancestors 'none'/); assert.equal(b['x-content-type-options'], 'nosniff');
    assert.equal(al(/rel="canonical" href="([^"]+)"/), 'https://roofpos.com/' + a); assert.doesNotMatch(m, /name="robots"/);
    baslik.add(al(/<title>(.+?)<\/title>/)); aciklama.add(al(/name="description" content="(.+?)"/));
    assert.doesNotMatch(m, /<script(?![^>]*src=)|\son\w+="|src="https?:/);
  }
  assert.equal(baslik.size, sayfalar.length + 1); assert.equal(aciklama.size, sayfalar.length + 1);
});

test('olmayan sayfa 404 verir', async () => {
  for (const u of ['/olmayan', '/a/b/c', '/404', '/Kafe', '/varlik', '/kurallar/acik-.caddy', '/acik/kafe.html', '/kafe/../olmayan']) {
    const y = await yeni.al(u); assert.equal(y.kod, 404, u); assert.match(y.m, /Bu adreste sayfa yok/); assert.match(y.m, /name="robots" content="noindex"/);
  }
});

test('bütün bağlantı, resim ve betikler sunucuda vardır', async () => {
  const sunulan = new Map(), bakilan = new Set();
  for (const s of [yeni, kapali]) {
    const kuyruk = ['/', ...sayfalar.map(a => '/' + a), '/kasa/index.html', '/kasa/mutfak.html', '/kasa/panel.html', '/kasa/gun-sonu.html'].map(u => ['', u]); bakilan.clear();
    while (kuyruk.length) {
      const [kim, u] = kuyruk.pop(), [y, capa] = u.replace(/&amp;/g, '&').split('#');
      if (!bakilan.has(y)) {
        bakilan.add(y); const r = await s.al(y); sunulan.set(y, r); assert.equal(r.kod, 200, `${kim} → ${y}`);
        const taban = new URL(y, 'http://roofpos.com'), ekle = l => l.forEach(x => { const v = new URL(x.replace(/&amp;/g, '&'), taban); if (v.host === 'roofpos.com' && /^http/.test(v.protocol)) kuyruk.push([y, v.pathname + v.search + v.hash]); });
        if (/html/.test(r.b['content-type'])) ekle([...r.m.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(x => x[1]).concat([...r.m.matchAll(/srcset="([^"]+)"/g)].flatMap(x => x[1].split(', ').map(p => p.split(' ')[0]))));
        else if (y.startsWith('/kasa/') && /javascript/.test(r.b['content-type'])) { assert.doesNotMatch(r.m, /\.\.\//, y); ekle([...r.m.matchAll(/\/varlik\/[\w/.-]+/g)].map(x => x[0])); if (y.endsWith('/menu.js')) ekle(fs.readdirSync(__dirname + '/../dosya/kasa/foto').map(f => { assert.ok(r.m.includes(f), f); return 'foto/' + f; })); }
        else if (/css/.test(r.b['content-type'])) ekle([...r.m.matchAll(/url\(([^)"]+)\)/g)].map(x => x[1]));
      }
      if (capa) assert.ok(sunulan.get(y).m.includes(`id="${capa}"`), `${kim} → ${u}`);
    }
  }
  // Depoya kullanılmayan görsel girmesin.
  const adlar = [...bakilan].join('\n'); for (const d of ['foto', 'gorsel', 'ekran', 'logo', 'font']) for (const f of fs.readdirSync(`${__dirname}/../dosya/${d}`)) assert.ok(adlar.includes(`/${d}/${f}`), 'kullanılmıyor: ' + f);
  const arama = JSON.parse(fs.readFileSync(__dirname + '/../dosya/destek-veri.js', 'utf8').match(/YARDIM = ([\s\S]*);/)[1]);
  for (const { u } of arama) { const [y, c] = u.split('#'), r = sunulan.get('/' + y.replace('.html', '')); assert.ok(r && (!c || r.m.includes(`id="${c}"`)), u); }
});

test('önbellek: özetli dosya uzun saklanır, eski özet saklanmaz, örnek kasa pencerede açılabilir', async () => {
  const v = (await yeni.al('/')).m.match(/\/varlik\/[0-9a-f]{12}\/stil\.css/)[0];
  assert.equal((await yeni.al(v)).b['cache-control'], 'public, max-age=31536000, immutable');
  const y = await yeni.al('/varlik/000000000000/stil.css'); assert.deepEqual([y.kod, y.b['cache-control']], [404, 'no-store']);
  const k = await yeni.al('/kasa/index.html?ilk=satis'); assert.match(k.b['content-security-policy'], /frame-ancestors 'self'/); assert.equal(k.b['x-robots-tag'], 'noindex');
  const e = (await yeni.al('/kafe')).b.etag; assert.equal((await yeni.al('/kafe', 'roofpos.com', { 'if-none-match': e })).kod, 304);
});

test('site haritası ve robots', async () => {
  const h = [...(await yeni.al('/sitemap.xml')).m.matchAll(/<loc>https:\/\/roofpos\.com\/(.*?)<\/loc>/g)].map(x => x[1]); assert.deepEqual(h.sort(), ['', ...sayfalar].sort());
  const r = await yeni.al('/robots.txt'); assert.match(r.b['content-type'], /^text\/plain/); assert.match(r.m, /Sitemap: https:\/\/roofpos\.com\/sitemap\.xml/);
  const kapaliYol = [...r.m.matchAll(/Disallow: (.*)/g)].map(x => x[1]); for (const a of sayfalar) assert.ok(!kapaliYol.some(k => ('/' + a).startsWith(k)), a);
});

test('hesap açma kapalıysa hiçbir düğme kayda gitmez; açıksa kayıt uygulamadadır', async () => {
  for (const a of ['', ...sayfalar]) {
    const k = (await kapali.al('/' + a)).m, n = (await yeni.al('/' + a)).m;
    assert.doesNotMatch(k, KAYIT, a); assert.doesNotMatch(k, /<a[^>]*>(?:<span[^>]*>)?(?:14 gün ücretsiz|Ücretsiz|Deneme hesabı aç)/, a); assert.match(k, /Yeni hesap açma şu an kapalı[^<]*<a href="mailto:destek@roofpos\.com/, a);
    assert.match(n, KAYIT, a); assert.doesNotMatch(n, /kayit-kapali/, a); for (const m of [k, n]) assert.match(m, /href="https:\/\/app\.roofpos\.com\/giris"/, a);
  }
  assert.doesNotMatch(fs.readFileSync(__dirname + '/../dosya/fiyat.js', 'utf8'), KAYIT);
});

test('deneme kurulumu: arama motorlarına kapalı, düğme ayarı sabit', async () => {
  for (const u of ['/', '/kafe', '/olmayan', '/kasa/index.html']) assert.match((await kapali.al(u)).b['x-robots-tag'], /noindex, nofollow/, u);
  assert.match((await kapali.al('/robots.txt')).m, /^Disallow: \/$/m); assert.equal((await kapali.al('/sitemap.xml')).kod, 404);
  assert.match(oku('deploy/roofpos/deneme/compose.yml'), /MARKETING_SIGNUP: kapali/); assert.match(oku('deploy/docker-compose.yml'), /MARKETING_SITE: \$\{MARKETING_SITE:-\}/);
});

test('fotoğraf kaynakları koşulların içindedir; taslak uyarısı uygulamadakiyle aynıdır', async () => {
  const m = (await yeni.al('/kullanim-kosullari')).m, b = m.slice(m.indexOf('id="fotograflar"'));
  assert.equal([...b.matchAll(/<li><a href="https:\/\/www\.flickr\.com\/photos\//g)].length, 6 + fs.readdirSync(__dirname + '/../dosya/kasa/foto').length);
  assert.match(b, /creativecommons\.org\/licenses\/by\/2\.0/); assert.ok(m.includes('11. Uygulanacak hukuk ve yetki'));
  assert.ok(oku('apps/web/src/pages/legal/LegalPage.tsx').includes(m.match(/TASLAK\.<\/b> (.*?)<\/p>/)[1]));
});

test('hizmet çalışanı yalnız uygulamanın yollarına karışır', async () => {
  const { m, b } = await yeni.al('/sw.js'); assert.equal(b['cache-control'], 'no-cache'); assert.equal((await yeni.al('/sw.js?asil=1')).m, 'ASIL-SW');
  let dinle; const alinan = []; vm.runInNewContext(m, { URL, self: { addEventListener: (_, f) => { dinle = f; } }, importScripts: u => alinan.push(u) }); assert.deepEqual(alinan, ['/sw.js?asil=1']);
  const durur = (u, mode = 'navigate') => { let d = false; dinle({ request: { mode, url: 'https://roofpos.com' + u }, stopImmediatePropagation: () => { d = true; } }); return d; };
  for (const u of ['/', '/fiyatlar', '/mutfak-ekrani', '/menu-ve-kampanya', '/olmayan']) assert.ok(durur(u), u);
  for (const u of ['/menu/kiyi', '/mutfak', '/uye?x=1', '/panel/market']) assert.ok(!durur(u), u);
  assert.ok(!durur('/assets/a.js', 'cors'));
});
