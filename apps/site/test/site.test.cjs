'use strict';
/* node --test apps/site/test/site.test.cjs   (CADDY=... ile gerçek Caddy) */
const { test, before, after } = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), vm = require('vm');
const http = require('http');
const { oku, kur, ac, bosKapi } = require('./sunucu.cjs'), S = require('../site.cjs');
const sayfalar = [...fs.readdirSync(__dirname + '/../kaynak').filter(f => /\.html$/.test(f)).map(f => f.slice(0, -5)).filter(a => a !== '404' && a !== 'index'), 'kullanim-kosullari', 'kvkk'];
const KAYIT = /app\.roofpos\.com\/kayit/;
let t, eski, yeni, kapali;
before(async () => { t = kur(); eski = await ac(t); yeni = await ac(t, { MARKETING_SITE: 'acik' }); kapali = await ac(t, { MARKETING_SIGNUP: 'kapali' }, { deneme: true }); }); // deneme kurulumunun bugünkü ayarı
after(async () => { for (const s of [eski, yeni, kapali]) await s?.kapat(); if (t) fs.rmSync(t, { recursive: true }); });

/* apps/web rotalarının ilk parçası: /menu/:slug → /menu */
const rotalar = () => new Set(['routes.tsx', 'pages/pos/routes.tsx', 'pages/pos/pos6Routes.tsx'].flatMap(f => [...oku('apps/web/src/' + f).matchAll(/<Route\b[^>]*?\bpath="(\/[^/:*"]*)/g)].map(x => x[1])));
const eskiTanitim = () => [...oku('apps/web/src/pages/site/LandingPage.tsx').match(/sitePages = \{([\s\S]*?)\}/)[1].matchAll(/'(\/[\w-]+)'/g)].map(x => x[1]);

test('anahtar kapalıyken ya da yanlış yazılınca ana adres bugünkü gibidir', async () => {
  // Boşluklu değer de sunucuyu durdurmamalı: aynı sunucu bütün adresleri verir.
  for (const ayar of [{}, { MARKETING_SITE: 'açık' }, { MARKETING_SITE: 'acik ', MARKETING_SIGNUP: 'kapali' }, { MARKETING_SITE: 'acik evet' }, { MARKETING_SITE: 'kapali', MARKETING_SIGNUP: 'kapali' }, { MARKETING_SITE: 'kapali' }]) {
    const s = await ac(t, ayar);
    try {
      for (const u of ['/', '/fiyatlar', '/kafe', '/olmayan', '/urunler', '/kvkk', '/giris', '/index.html']) { const y = await s.al(u); assert.deepEqual([y.kod, y.m, y.b['content-security-policy']], [200, 'UYGULAMA', undefined], u); }
      assert.equal((await s.al('/sw.js')).m, 'ASIL-SW');
      assert.match((await s.al('/sitemap.xml')).m, /roofpos\.com\/fiyatlar/);
    } finally { await s.kapat(); }
  }
});

test('kayıt kapalıyken MARKETING_SITE boş da olsa acik yazılmış gibi açıktır', async () => {
  const s = await ac(t, { MARKETING_SITE: 'acik', MARKETING_SIGNUP: 'kapali' }, { deneme: true });
  try {
    for (const u of ['/', ...sayfalar.map(a => '/' + a), '/olmayan', '/urunler', '/giris', '/menu/kiyi-kahve', '/sw.js', '/kasa/index.html', '/api/v1/me', '/robots.txt', '/runtime-config.js']) assert.deepEqual(ayikla(await kapali.al(u)), ayikla(await s.al(u)), u);
    assert.match((await kapali.al('/kafe')).m, /kayit-kapali/);
    for (const ad of ['app.roofpos.com', 'pos.roofpos.com', 'menu.roofpos.com']) for (const u of ['/', '/kafe', '/fiyatlar', '/giris']) assert.equal((await kapali.al(u, ad)).m, 'UYGULAMA', ad + u);
  } finally { await s.kapat(); }
  assert.deepEqual(fs.readdirSync(t + '/site/kurallar').sort(), ['-kapali.caddy', 'acik-.caddy', 'acik-kapali.caddy']);
});

/* Yayımlanan metin dosyaları: [yol, içerik] */
const yayimlanan = kok => fs.readdirSync(kok, { recursive: true }).filter(f => /\.(html|js|css|json|txt|xml|svg|caddy|webmanifest)$/.test(f)).map(f => [f.replace(/^varlik\/\w+\//, 'varlik/'), fs.readFileSync(`${kok}/${f}`, 'utf8')]);
/* Ziyaretçinin ve arama motorunun okuduğu yazı: etiketler çıkar, açıklama ve etiket yazıları kalır. */
const gorunen = h => [h.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' '), ...[...h.matchAll(/\b(?:content|alt|aria-label|title|placeholder|value)="([^"]*)"/g)].map(x => x[1])].join('\n');
/* Kendi fiyatlarımız hesaplayıcının dosyasından okunur; toplamlar sayfalarda yazdığı gibi eklenir. */
const F = vm.runInNewContext(fs.readFileSync(__dirname + '/../dosya/fiyat.js', 'utf8').match(/const FIYAT = (\{[\s\S]*?\});/)[1].replace(/^/, '(') + ')');
const TUTAR = [F.tek, F.cok, F.fazla, ...Object.values(F.modul), 1770, 2060, 2124, 2130, 2470, 6280];
const SAYI = new RegExp(`(?<![\\d.,])(?:${[...new Set(TUTAR.flatMap(n => [String(n), n.toLocaleString('tr-TR')]))].join('|').replace(/\./g, '\\.')})(?!\\d|[.,]\\d)`, 'g');
const SOZ = /data-f=|billing\/plans|fiyat\.js|monthlyPerBranch|\+ KDV|bedava|[Kk]urulum ücreti|şube başına ayda|ayda (?:<[^>]*>)?₺|sayısı (?:fiyatı|ücreti|tutarı) |temel paket ucuzlar|ücreti düşer|Tek şube, (?:aylık|KDV)|data-sube|data-mod/;
/* Aynı sayının örnek satış ve üretim rakamı olarak geçtiği yerler. */
const ORNEK = { gelistirici: ['190', '190'], 'menu-ve-kampanya': ['240'], 'pastane-firin': ['240', '240'] };
const fiyatlar = kok => yayimlanan(kok).flatMap(([f, m]) => {
  const a = f.match(/^(?:acik|kapali)\/(.+)\.html$/)?.[1], l = SOZ.test(m) ? [`${f}: ${m.match(SOZ)[0]}`] : [];
  if (/\.(css|svg|caddy)$/.test(f)) return l;
  const s = (a ? gorunen(m) : m).match(SAYI) || []; for (const x of ORNEK[a] || []) if (s.includes(x)) s.splice(s.indexOf(x), 1);
  return l.concat(s.map(x => `${f}: ${x}`));
});

test('fiyat gizliyken yayımlanan hiçbir dosyada kendi fiyatımız yoktur', async () => {
  assert.equal(S.fiyatGoster, false); assert.equal(TUTAR.length, 18);
  assert.deepEqual(fiyatlar(t + '/site'), []);
  for (const s of [yeni, kapali]) {
    const m = (await s.al('/fiyatlar')).m, govde = m.slice(m.indexOf('<main'), m.indexOf('</main>'));
    assert.doesNotMatch(govde, /<(?:form|input|button)\b|₺/); assert.equal([...govde.matchAll(/<a class="(?:tut|dug)" href="mailto:destek@roofpos\.com\?subject=[^"]+"[^>]*>Bize yazın<\/a>/g)].length, 11);
    for (const ad of Object.keys(F.modul)) { const [, b, k] = fs.readFileSync(__dirname + '/../kaynak/fiyatlar.html', 'utf8').match(new RegExp(`data-mod="${ad}"[^>]*><span><b>(.*?)</b><small>(.*?)</small>`)); assert.ok(govde.includes(`<b>${b}</b><small>${k}</small>`), b); }
    for (const a of ['', 'kafe', 'bar', 'sorular', 'stok-recete', 'fast-food']) assert.match((await s.al('/' + a)).m, /<a [^>]*href="mailto:destek@roofpos\.com\?subject=Roof%20POS%20fiyat%C4%B1"[^>]*>[Bb]ize yazın<\/a>/, a);
  }
});

test('fiyatGoster true olunca fiyatlı site ve hesaplayıcı geri gelir', async () => {
  const f = kur({ fiyatli: true }), s = await ac(f, { MARKETING_SITE: 'acik' });
  try {
    const bul = fiyatlar(f + '/site').join('\n'); // aynı tarayıcı fiyatlı sitede her birini yakalar
    for (const n of TUTAR) assert.match(bul, new RegExp(`: ${n.toLocaleString('tr-TR').replace('.', '\\.')}(\n|$)`), String(n));
    const m = (await s.al('/fiyatlar')).m; assert.match(m, /2<\/span> ay bedava/); assert.match(m, /data-sube="1"/); assert.equal((await s.al(m.match(/\/varlik\/\w+\/fiyat\.js/)[0])).kod, 200);
    assert.match((await s.al('/')).m, /Kasa dahil ayda <span data-f="toplam">₺1\.770/); assert.match((await s.al('/')).m, /Kurulum ücreti yok/); assert.match(fs.readFileSync(`${f}/site/varlik/${m.match(/varlik\/(\w+)/)[1]}/site.js`, 'utf8'), /billing\/plans/);
  } finally { await s.kapat(); fs.rmSync(f, { recursive: true }); }
});

test('yayımlanan sayfalarda boş yer, avukat notu ve taslak sözleşme yoktur', async () => {
  for (const [f, m] of yayimlanan(t + '/site')) if (/^(acik|kapali)\/.*\.html$/.test(f)) {
    assert.doesNotMatch(m, /AVUKAT|TASLAK|-taslak|<!--\/?(?:fiyat|kayit|metin|magaza)|\{\{/, f); assert.doesNotMatch(gorunen(m.replace(/<(pre|code)\b[\s\S]*?<\/\1>|<section id="fotograflar">[\s\S]*?<\/section>/g, '')), /\[/, f); // kod örnekleri ve fotoğrafların özgün adları dışında
  }
  for (const s of [yeni, kapali]) for (const a of ['/kullanim-kosullari', '/kvkk']) {
    const { m } = await s.al(a); assert.match(m, /şirketi kuruluş aşamasında/); assert.match(m, /Gerçek müşteri bilgisi girilmez/); assert.match(m, /<section><h2>İletişim<\/h2><p><a href="mailto:destek@roofpos\.com">/); assert.doesNotMatch(m, /<h2>\d+\. /);
  }
  // Olmayan metin varmış gibi anlatılmaz.
  for (const s of [yeni, kapali]) for (const u of ['/sorular', (await s.al('/destek')).m.match(/\/varlik\/\w+\/destek-veri[\w-]*\.js/)[0]]) { const { m } = await s.al(u); assert.match(m, /Aydınlatma metni şirket kurulunca yayımlanacak/, u); assert.doesNotMatch(m, /Hangi verinin neden işlendiği/, u); }
});

test('KVKK sayfasında yazdığı gibi sitede form gönderimi, çerez ve ölçüm yoktur', async () => {
  assert.match((await kapali.al('/kvkk')).m, /form, çerez ya da ziyaret ölçümü yok/);
  for (const [f, m] of yayimlanan(t + '/site')) {
    assert.doesNotMatch(m, /document\.cookie|sendBeacon|XMLHttpRequest|\bfetch\(|WebSocket|<form[^>]*\b(?:action|method)=/, f);
  }
  // Tarayıcıda saklanan tek şey görünüm seçimidir ve sayfa bunu söyler.
  for (const [f, m] of yayimlanan(t + '/site')) if (/\.(html|js)$/.test(f) && !f.endsWith('/tema.js')) assert.doesNotMatch(m, /localStorage|sessionStorage|indexedDB/, f);
  for (const s of [yeni, kapali]) assert.match((await s.al('/kvkk')).m, /Açık ya da Koyu görünümü seçerseniz bu tercih yalnız tarayıcınızda saklanır, bize gönderilmez\. Sistem’i seçince silinir\./);
  for (const u of ['/', '/kvkk', '/cihazlar']) assert.equal((await kapali.al(u)).b['set-cookie'], undefined, u);
  assert.match(oku('deploy/Caddyfile'), /\tlog \{\n\t\toutput stdout/); // "teknik kayıt tutulur" cümlesinin dayanağı
});

/* Telefon uygulaması mağazalardan gelir; siteyi telefonun ekranına ekleme diye bir yol anlatılmaz. */
const KISAYOL = /k[ıi]sayol|ana ekran(?:a|ına|ınıza)?\s+ekle|ana ekranına|uygulama gibi (?:gir|aç|kullan|tek dok)|add to home|mağazada[^.]{0,30}uygulama[^.]{0,20}yok|mağazadan[^.]{0,40}(?:gerekmez|indirmez|indirilmez)|(?:indirmeniz|indirmek)[^.]{0,20}gerek(?:mez|miyor)/i;
test('kısayol ekleme anlatılmaz; mağazalar yayımlanınca diye söylenir, uydurma indirme bağlantısı yoktur', async () => {
  for (const y of ['Telefona kısayol eklemek', 'Ana Ekrana Ekle’yi seçin', 'isterse ana ekranına ekler', 'Safari’den açılır, ana ekrana eklenir', 'Hayır, mağazada uygulama yok', 'Mağazadan uygulama indirmez', 'mağazadan indirmeniz gerekmez']) assert.match(y, KISAYOL, y);
  for (const [f, m] of yayimlanan(t + '/site')) if (/\.(html|js)$/.test(f)) { assert.doesNotMatch(m, KISAYOL, `${f}: ${m.match(KISAYOL)?.[0]}`); assert.doesNotMatch(m, /apps\.apple\.com|play\.google\.com/, f); }
  for (const a of ['/', '/cihazlar', '/sorular']) for (const s of [yeni, kapali]) { const { m } = await s.al(a); assert.match(m, /App Store/, a); assert.match(m, /Google Play/, a); assert.match(m, /yayımlanınca|Henüz yayımlanmadılar/, a); }
});

/* Programın yerine geçen çizim: sitede yalnız çalışan programdan alınmış görüntü durur. */
test('taklit kasa, pencerede açılan örnek ve HTML ile çizilmiş ekran yoktur; eski adresleri sayfasına gider', async () => {
  for (const [f, m] of yayimlanan(t + '/site')) { assert.ok(!f.startsWith('kasa/'), f); if (/\.(html|js|css)$/.test(f)) assert.doesNotMatch(m, /<(?:iframe|dialog|canvas)\b|data-ornek|[öÖ]rnek (?:kasa|panel|masalar|mutfak ekran)|(?:href|src)="\/?kasa\/|class="(?:fis|pano|gor|liste|yazisma|dosya)"|role="img"/, f); }
  assert.ok(!fs.existsSync(__dirname + '/../dosya/kasa/index.html'));
  for (const s of [yeni, kapali]) for (const [u, y] of [['/kasa', 'satis-ekrani'], ['/kasa/', 'satis-ekrani'], ['/kasa/index.html?ilk=masalar&ad=kasa', 'satis-ekrani'], ['/kasa/mutfak.html?ad=kasa', 'mutfak-ekrani'], ['/kasa/panel.html', 'raporlar'], ['/kasa/gun-sonu.html?ad=kasa', 'odeme-gun-sonu'], ['/kasa/foto/ayran.webp', 'satis-ekrani']]) {
    const r = await s.al(u); assert.deepEqual([r.kod, r.b.location], [302, '/' + y], u); assert.equal((await s.al('/' + y)).kod, 200, y);
  }
  // Örneğin yerinde duran bağlantı destek adresine yazdırır.
  for (const s of [yeni, kapali]) for (const a of ['', 'satis-ekrani', 'kafe', 'raporlar']) assert.match((await s.al('/' + a)).m, /<a class="bag" href="mailto:destek@roofpos\.com\?subject=Roof%20POS%20canl%C4%B1%20g%C3%B6sterim">Canlı göstermemizi isteyin<\/a>/, a);
});

test('iki mağaza adresi yazılınca indirme düğmeleri ve metin kendiliğinden gelir', async () => {
  const A = 'https://apps.apple.com/tr/app/ornek/id1', G = 'https://play.google.com/store/apps/details?id=com.ornek&hl=tr', f = kur({ magaza: [A, G] });
  try {
    for (const hal of ['acik', 'kapali']) for (const a of ['index', 'cihazlar']) {
      const m = fs.readFileSync(`${f}/site/${hal}/${a}.html`, 'utf8');
      assert.ok(m.includes(`href="${A}">App Store’dan indirin</a>`) && m.includes(`href="${G.replace('&', '&amp;')}">Google Play’den indirin</a>`), a); assert.doesNotMatch(m, /yayımlanınca buradan|Henüz yayımlanmadılar/, a);
    }
    for (const a of ['sorular', 'ozellikler']) assert.doesNotMatch(fs.readFileSync(`${f}/site/acik/${a}.html`, 'utf8'), /(?:H|h)enüz yayımlanmadı(?:lar)?[.<]/, a);
  } finally { fs.rmSync(f, { recursive: true }); }
  for (const [adresler, ne] of [[[A, ''], /magaza\.googlePlay boş/], [['', G], /magaza\.appStore boş/], [['https://ornek.com/uygulama', G], /mağaza adresi değil/]]) assert.throws(() => kur({ magaza: adresler }), e => ne.test(String(e.stderr)));
});

const STIL = fs.readFileSync(__dirname + '/../dosya/stil.css', 'utf8');
const tanim = s => Object.fromEntries([...s.matchAll(/(--[\w-]+|color-scheme):([^;}]+)/g)].map(x => [x[1], x[2]]));
test('karanlık mod: her sayfada stilden önce çalışır, seçim menüdedir, betiksiz de sistem ayarına uyar', async () => {
  for (const s of [yeni, kapali]) for (const a of ['', ...sayfalar, 'olmayan']) {
    const { m, b } = await s.al('/' + a), bas = m.slice(0, m.indexOf('</head>'));
    assert.match(b['content-security-policy'], /script-src 'self';/, a); assert.ok(bas.indexOf('/tema.js"></script>') > 0 && bas.indexOf('/tema.js"></script>') < bas.indexOf('rel="stylesheet"'), a); assert.ok(bas.lastIndexOf('name="theme-color"') < bas.indexOf('/tema.js'), a);
    assert.deepEqual([...bas.matchAll(/name="theme-color" content="(#\w+)" media="\(prefers-color-scheme:(\w+)\)"/g)].map(x => x.slice(1)), [['#ffffff', 'light'], ['#0c0c0c', 'dark']], a); assert.match(bas, /<meta name="color-scheme" content="light dark">/);
    for (const [ad, ...once] of [['gorunum-ust', 'class="hesap-bag"'], ['gorunum-menu', 'id="menu"']]) { const i = m.indexOf(`name="${ad}"`); assert.ok(i > m.indexOf(once[0]), a); assert.deepEqual([...m.matchAll(new RegExp(`name="${ad}" value="(\\w+)" data-gorunum( checked)?>([^<]+)<`, 'g'))].map(x => x.slice(1)), [['sistem', ' checked', 'Sistem'], ['acik', undefined, 'Açık'], ['koyu', undefined, 'Koyu']]); }
    assert.equal([...m.matchAll(/class="gorunum[^"]*" hidden/g)].length, 2, a); // betik açar
  }
});

test('koyu renkler: iki tanım aynı, sayfa stillerinde renk kodu yok, karşıtlık yeterli', () => {
  const acik = tanim(STIL.match(/:root\{color-scheme:light[^}]*\}/)[0]), sistem = tanim(STIL.match(/@media screen and \(prefers-color-scheme:dark\)\{:root:not\(\[data-tema=acik\]\)\{([^}]*)\}/)[1]), secim = tanim(STIL.match(/@media screen\{:root\[data-tema=koyu\]\{([^}]*)\}/)[1]);
  for (const r of [acik, sistem]) for (const [k, v] of Object.entries(r)) if (k !== 'color-scheme') assert.match(v, /^#([0-9a-f]{3}|[0-9a-f]{6})$/, k);
  assert.deepEqual(sistem, secim); assert.deepEqual(Object.keys(sistem).sort(), Object.keys(acik).sort()); assert.equal(sistem['color-scheme'], 'dark');
  // Renk yalnız tanımlarda yazılır. Dışında kalanlar iki görünümde de değişmeyen koyu şerit, fotoğraf üstü yazı ve sarı düğmedir.
  for (const f of ['dosya/stil.css', ...fs.readdirSync(__dirname + '/../kaynak').filter(f => f.endsWith('.css')).map(f => 'kaynak/' + f)]) for (const l of fs.readFileSync(`${__dirname}/../${f}`, 'utf8').split('\n')) {
    if (/^(:root|@media\(prefers-color-scheme|@media screen( and \(prefers-color-scheme:dark\))?\{:root)/.test(l)) continue; const k = l.replace(/url\("[^"]*"\)/g, '');
    for (const [r] of k.matchAll(/#[0-9a-f]{3,8}\b|\brgba?\([^)]*\)/gi)) assert.ok((/^#fff$/.test(r) && /color:#fff/.test(k) && !/background:#fff/.test(k)) || ['#f5b51f', '#120e0c'].includes(r), `${f}: ${r}`);
    if (/background:var\(--safran\)/.test(k)) assert.doesNotMatch(k, /background:var\(--safran\)[^}]*;color:var\(--ink\)/, f);
  }
  const isik = h => { const [r, g, b] = (h.length === 4 ? h.replace(/\w/g, '$&$&') : h).match(/\w\w/g).map(x => { x = parseInt(x, 16) / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const oran = (a, b) => { const [x, y] = [isik(a), isik(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  for (const [ad, r] of [['açık', acik], ['koyu', sistem]]) {
    for (const z of ['--zemin', '--tas', '--kutu']) for (const y of ['--ink', '--ikinci']) assert.ok(oran(r[y], r[z]) >= 4.5, `${ad} ${y} ${z}`);
    for (const z of ['--zemin', '--kutu']) for (const y of ['--kenarlik', '--kirmizi']) assert.ok(oran(r[y], r[z]) >= 3, `${ad} ${y} ${z}`);
    for (const [c, z] of [['--cizgi', '--zemin'], ['--cizgi-tas', '--tas']]) assert.ok(oran(r[c], r[z]) > 1.2 && oran(r[c], r[z]) < 3, `${ad} ${c} ${z}`); // çizgi görünür ama öne çıkmaz
  }
  assert.ok(oran('#111111', '#ffedb3') >= 4.5);
  assert.equal(acik['--ink'], '#111111');
  assert.equal(acik['--tas'], '#f1f1f1');
});

test('adres çubuğunun rengi iki görünümde de sayfa zemininin rengidir', () => {
  const metin = (y) => fs.readFileSync(`${__dirname}/../${y}`, 'utf8'), css = metin('dosya/stil.css'), kurucu = metin('kur.cjs'), tema = metin('dosya/tema.js');
  const zemin = { light: css.match(/^:root\{color-scheme:light;--zemin:([^;]+)/m)[1], dark: css.match(/data-tema=koyu\]\{color-scheme:dark;--zemin:([^;]+)/)[1] };
  const uzun = (r) => r.length === 4 ? '#' + [...r.slice(1)].map((h) => h + h).join('') : r;
  for (const [ad, secim] of [['light', 'acik'], ['dark', 'koyu']]) {
    assert.equal(kurucu.match(new RegExp(`theme-color" content="([^"]+)" media="\\(prefers-color-scheme:${ad}\\)"`))[1], uzun(zemin[ad]), ad);
    assert.equal(tema.match(new RegExp(`${secim}: '(#[^']+)'`))[1], uzun(zemin[ad]), secim);
  }
});

/* İki sürümü olan ekran: deponun kopyasına bir koyu dosya konarak denenir. */
test('koyu sürümü olan ekran iki görünümde ayrı resim verir, olmayan tek kalır', () => {
  const f = kur({ dosya: (k, kopya) => { for (const w of [1000, 2000]) kopya(`${k}/ekran/masalar-kesit-${w}.webp`, `${k}/ekran/masalar-kesit-koyu-${w}.webp`); kopya(`${k}/ekran/tel-masalar-780.webp`, `${k}/ekran/tel-masalar-koyu-780.webp`); } });
  try {
    const m = fs.readFileSync(f + '/site/acik/satis-ekrani.html', 'utf8'), g = fs.readFileSync(f + '/site/acik/garson-telefonu.html', 'utf8');
    assert.match(m, /<picture class="acikta">(?:(?!<\/picture>).)*masalar-kesit-1000\.webp(?:(?!<\/picture>).)*loading="lazy"(?:(?!<\/picture>).)*<\/picture><picture class="koyuda">(?:(?!<\/picture>).)*masalar-kesit-koyu-1000\.webp(?:(?!<\/picture>).)*loading="lazy"/);
    assert.match(g, /<img class="ekran telefon acikta" src="[^"]*tel-masalar-780\.webp"[^>]*loading="lazy"[^>]*><img class="ekran telefon koyuda" src="[^"]*tel-masalar-koyu-780\.webp"[^>]*loading="lazy"/);
    assert.match(m, /<img class="ekran" src="[^"]*\/satis-1000\.webp"|<img class="ekran koyuda" src="[^"]*satis-koyu/);
  } finally { fs.rmSync(f, { recursive: true }); }
  assert.match(STIL, /:root\[data-tema=acik\] \.koyuda,:root\[data-tema=koyu\] \.acikta\{display:none!important\}/);
});

test('yasal metindeki boşluklar dolunca sözleşme kendiliğinden geri gelir', async () => {
  const f = kur({ metin: m => m.replace(/\[AVUKAT:[^\]]*\]/g, '').replace(/\[(\d+)\]/g, '$1').replace(/\[[A-ZÇĞİÖŞÜ][^\]\n]*\]/g, 'DOLU').replace('{ DOLU }', '[TERMS, PRIVACY_NOTICE]').replace('LEGAL_TEXTS = DOLU', 'LEGAL_TEXTS = [TERMS, PRIVACY_NOTICE]') });
  try {
    const m = fs.readFileSync(f + '/site/acik/kullanim-kosullari.html', 'utf8'), k = fs.readFileSync(f + '/site/kapali/kvkk.html', 'utf8');
    assert.match(fs.readFileSync(f + '/site/kapali/sorular.html', 'utf8'), /Hangi verinin neden işlendiği <a href="\/kvkk">/);
    assert.ok(m.includes('11. Uygulanacak hukuk ve yetki') && k.includes('9. Başvuru')); assert.doesNotMatch(m + k, /kuruluş aşamasında/); assert.ok(m.includes('id="fotograflar"'));
    assert.ok(oku('apps/web/src/pages/legal/LegalPage.tsx').includes(m.match(/TASLAK\.<\/b> (.*?)<\/p>/)[1]));
  } finally { fs.rmSync(f, { recursive: true }); }
  // Tek bir boş yer bile kalsa ara metin durur.
  const y = kur({ metin: m => m.replace(/\[AVUKAT:[^\]]*\]/g, '').replace(/\[(?!90)(\d+)\]/g, '$1').replace(/\[(?!TERMS)[A-ZÇĞİÖŞÜ][^\]\n]*\]/g, 'DOLU') });
  try { assert.match(fs.readFileSync(y + '/site/acik/kullanim-kosullari.html', 'utf8'), /kuruluş aşamasında/); } finally { fs.rmSync(y, { recursive: true }); }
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
    assert.equal((await yeni.al(e + '?utm_source=a&b=1')).b.location, y.replace(/(#.*)?$/, '?utm_source=a&b=1$1'));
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
    const kuyruk = ['/', ...sayfalar.map(a => '/' + a)].map(u => ['', u]); bakilan.clear();
    while (kuyruk.length) {
      const [kim, u] = kuyruk.pop(), [y, capa] = u.replace(/&amp;/g, '&').split('#');
      if (!bakilan.has(y)) {
        bakilan.add(y); const r = await s.al(y); sunulan.set(y, r); assert.equal(r.kod, 200, `${kim} → ${y}`);
        const taban = new URL(y, 'http://roofpos.com'), ekle = l => l.forEach(x => { const v = new URL(x.replace(/&amp;/g, '&'), taban); if (v.host === 'roofpos.com' && /^http/.test(v.protocol)) kuyruk.push([y, v.pathname + v.search + v.hash]); });
        if (/html/.test(r.b['content-type'])) ekle([...r.m.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(x => x[1]).concat([...r.m.matchAll(/srcset="([^"]+)"/g)].flatMap(x => x[1].split(', ').map(p => p.split(' ')[0]))));
        else if (/css/.test(r.b['content-type'])) ekle([...r.m.matchAll(/url\(([^)"]+)\)/g)].map(x => x[1]));
      }
      if (capa) assert.ok(sunulan.get(y).m.includes(`id="${capa}"`), `${kim} → ${u}`);
    }
  }
  // Depoya kullanılmayan görsel girmesin.
  const adlar = [...bakilan].join('\n'); for (const d of ['foto', 'gorsel', 'ekran', 'logo', 'font']) for (const f of fs.readdirSync(`${__dirname}/../dosya/${d}`)) assert.ok(adlar.includes(`/${d}/${f}`), 'kullanılmıyor: ' + f);
  for (const [s, ad] of [[yeni, 'destek-veri'], [kapali, 'destek-veri-kapali']]) {
    const d = (await s.al('/destek')).m.match(new RegExp(`/varlik/\\w+/${ad}\\.js`))[0], arama = JSON.parse((await s.al(d)).m.match(/YARDIM = ([\s\S]*);/)[1]); assert.ok(arama.length > 70);
    for (const { u, t: yazi } of arama) { const [y, c] = u.split('#'), r = sunulan.get(y); assert.ok(r && (!c || r.m.includes(`id="${c}"`)), u); assert.doesNotMatch(yazi, /<!--|\{\{| [.,] /, u); }
  }
});

test('önbellek: özetli dosya uzun saklanır, eski özet saklanmaz', async () => {
  const v = (await yeni.al('/')).m.match(/\/varlik\/[0-9a-f]{12}\/stil\.css/)[0];
  assert.equal((await yeni.al(v)).b['cache-control'], 'public, max-age=31536000, immutable');
  const y = await yeni.al('/varlik/000000000000/stil.css'); assert.deepEqual([y.kod, y.b['cache-control']], [404, 'no-store']);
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
    assert.doesNotMatch(k, /14 gün(?:lük)?(?: boyunca| ücretsiz)|[Hh]esap açınca|[Kk]ayıt olduğunuzda|Hesap açın,/, a);
    assert.match(n, KAYIT, a); assert.doesNotMatch(n, /kayit-kapali/, a); for (const m of [k, n]) assert.match(m, /href="https:\/\/app\.roofpos\.com\/giris"/, a);
  }
  assert.doesNotMatch(fs.readFileSync(__dirname + '/../dosya/fiyat.js', 'utf8'), KAYIT);
});

test('deneme kurulumu: arama motorlarına kapalı, düğme ayarı sabit', async () => {
  for (const u of ['/', '/kafe', '/olmayan']) assert.match((await kapali.al(u)).b['x-robots-tag'], /noindex, nofollow/, u);
  assert.match((await kapali.al('/robots.txt')).m, /^Disallow: \/$/m); assert.equal((await kapali.al('/sitemap.xml')).kod, 404);
  assert.match(oku('deploy/roofpos/deneme/compose.yml'), /MARKETING_SIGNUP: kapali/); assert.match(oku('deploy/docker-compose.yml'), /MARKETING_SITE: \$\{MARKETING_SITE:-\}/);
});

test('fotoğraf kaynakları koşulların içindedir', async () => {
  const m = (await yeni.al('/kullanim-kosullari')).m, b = m.slice(m.indexOf('id="fotograflar"'));
  assert.equal([...b.matchAll(/<li><a href="https:\/\/www\.flickr\.com\/photos\//g)].length, 4 + fs.readdirSync(__dirname + '/../urun-foto').filter(f => f.endsWith('.webp')).length);
  assert.match(b, /creativecommons\.org\/licenses\/by\/2\.0/);
});

test('hizmet çalışanı yalnız uygulamanın yollarına karışır', async () => {
  const { m, b } = await yeni.al('/sw.js'); assert.equal(b['cache-control'], 'no-cache'); assert.equal((await yeni.al('/sw.js?asil=1')).m, 'ASIL-SW');
  let dinle; const alinan = []; vm.runInNewContext(m, { URL, self: { addEventListener: (_, f) => { dinle = f; } }, importScripts: u => alinan.push(u) }); assert.deepEqual(alinan, ['/sw.js?asil=1']);
  const durur = (u, mode = 'navigate') => { let d = false; dinle({ request: { mode, url: 'https://roofpos.com' + u }, stopImmediatePropagation: () => { d = true; } }); return d; };
  for (const u of ['/', '/fiyatlar', '/mutfak-ekrani', '/menu-ve-kampanya', '/olmayan']) assert.ok(durur(u), u);
  for (const u of ['/menu/kiyi', '/mutfak', '/uye?x=1', '/panel/market']) assert.ok(!durur(u), u);
  assert.ok(!durur('/assets/a.js', 'cors'));
});
