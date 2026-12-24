'use strict';
/* roofpos.com tanıtım sitesini kurar.   node apps/site/kur.cjs <çıktı klasörü>
   Kaynak: kaynak/AD.html (üstte künye, altta <main> içi). Kullanım ve yazım kuralları: README.md
   Çıktı:
     kurallar/*.caddy   yayın anahtarının açtığı sunucu kuralları (deploy/Caddyfile alır). Adı "MARKETING_SITE-MARKETING_SIGNUP"
                        değerleridir; kayıt kapalıyken MARKETING_SITE boş da olsa site açıktır
     acik/, kapali/     sayfalar; "kapali" yeni hesap açmanın kapalı olduğu kurulum içindir
     varlik/<özet>/     stil, betik, görsel; adresinde özet olduğu için uzun süre saklanabilir */
const fs = require('fs'), yol = require('path'), { createHash } = require('crypto'), K = __dirname, S = require('./site.cjs'), sec = require('./secim.cjs'), arama = require('./arama.cjs');
const olcu = JSON.parse(fs.readFileSync(K + '/olcu.json', 'utf8')), D = S.dis, KOK = 'https://roofpos.com', POSTA = 'destek@roofpos.com', ADRES = 'Uncubozköy Mah. 5515. Sk. No: 19/A, Yunusemre / Manisa';
const FIYAT = S.fiyatGoster;
const CIKTI = process.argv[2] && yol.resolve(process.argv[2]);
if (!CIKTI || (fs.existsSync(CIKTI) && fs.readdirSync(CIKTI).length)) { console.error('Boş ya da yeni bir çıktı klasörü yazın: node apps/site/kur.cjs <klasör>'); process.exit(1); }
const esc = s => s.replace(/&(?!\w+;|#)/g, '&amp;').replace(/"/g, '&quot;');
const hepsi = [...S.urunler.flatMap(g => g[1]), ...S.isletme, ...S.destek, ...S.duz], bul = a => hepsi.find(x => x[0] === a);
const uyari = [], bekleyen = new Set();
const MAGAZA = [['appStore', 'App Store’dan indirin', /^https:\/\/apps\.apple\.com\/[\w./?=&%-]+$/], ['googlePlay', 'Google Play’den indirin', /^https:\/\/play\.google\.com\/store\/apps\/details\?id=[\w.&=%-]+$/]];
if (Object.values(S.magaza).some(Boolean)) for (const [ad, , bicim] of MAGAZA) if (!bicim.test(S.magaza[ad])) { console.error(`Site kurulmadı:\n  site.cjs içindeki magaza.${ad} ${S.magaza[ad] ? 'mağaza adresi değil: ' + S.magaza[ad] : 'boş. İki mağaza adresi birlikte yazılır.'}`); process.exit(1); }

/* Koyu görünümdeki sürüm: olcu.json içinde AD-koyu, ya da aynı klasörde AD-koyu-<genişlik>.webp (dar ekran için AD-koyu-dar.webp). Yoksa açık olan iki görünümde de kullanılır. */
const varMi = f => fs.existsSync(`${K}/dosya/${f}`);
function koyusu(ad) {
  const o = olcu[ad], d = `${o.dosya || ad}-koyu`; if (olcu[ad + '-koyu']) return ad + '-koyu';
  if (!o.boylar.every(w => varMi(`${o.yol}/${d}-${w}.webp`))) return null;
  const dar = o.dar && [`${o.yol}/${d}-dar.webp`, o.dar[0].replace(/-dar(?=[-.])/, '-koyu-dar')].find(varMi); // dar ekranın koyusu çekilmediyse açığı kullanılır
  olcu[ad + '-koyu'] = { ...o, dosya: d, ...(dar && { dar: [dar, ...o.dar.slice(1)] }) }; return ad + '-koyu';
}
function img(ad, alt, boy, sinif = '', tek = false) {
  const o = olcu[ad]; if (!o) throw Error('Görsel yok: ' + ad);
  const k = !tek && koyusu(ad); if (k) return ikili(img(ad, alt, boy, sinif, true), img(k, alt, boy, sinif, true));
  const f = w => `${o.yol}/${o.dosya || ad}-${w}.webp`, set = o.boylar.length > 1 ? ` srcset="${o.boylar.map(w => `${f(w)} ${w}w`).join(', ')}" sizes="${boy || '100vw'}"` : '';
  const g = `<img${sinif ? ` class="${sinif}"` : ''} src="${f(o.boylar[0])}"${set} width="${o.w}" height="${o.h}" loading="lazy" alt="${esc(alt || '')}">`;
  return o.dar ? `<picture><source media="(max-width:699px)" srcset="${o.dar[0]}" width="${o.dar[1]}" height="${o.dar[2]}">${g}</picture>` : g;
}
/* Açık ve koyu sürüm yan yana durur, stil yalnız birini gösterir; tarayıcı görünmeyeni indirmez. */
const ikili = (acik, koyu) => [[acik, 'acikta'], [koyu, 'koyuda']].map(([h, s]) => h.replace(/^<(\w+)(?: class="([^"]*)")?/, (_, e, v) => `<${e} class="${v ? v + ' ' : ''}${s}"`)).join('');
const logo = (ek = '') => ikili(...['logo', 'roofpos-logo-beyaz'].map(f => `<img src="logo/${f}.svg" alt="Roof POS ana sayfa" width="792" height="144"${ek || ''}>`));
/* Görünüm seçimi: geniş ekranda üst çubukta, telefonda menünün içinde. tema.js açar; betik kapalıysa görünmez, sistem ayarı geçerlidir. */
const gorunum = ad => `<fieldset><legend>Görünüm</legend>${[['sistem', 'Sistem'], ['acik', 'Açık'], ['koyu', 'Koyu']].map(([v, y], i) => `<label><input type="radio" name="${ad}" value="${v}" data-gorunum${i ? '' : ' checked'}>${y}</label>`).join('')}</fieldset>`;
const oge = simdi => ([a, b, c]) => `<li><a href="${a}.html"${a === simdi ? ' aria-current="page"' : ''}><span>${b}</span><small>${c}</small></a></li>`;
const resim = (ad, yazi, href) => `<a class="menu-resim" href="${href}">${img(ad, '', '300px')}<span>${yazi}</span></a>`;

function ust(a) {
  const li = oge(a), ic = l => l.some(x => x[0] === a) ? ' class="burada"' : '', d = ([x, y]) => `<a class="duz" href="${x}.html"${x === a ? ' aria-current="page"' : ''}>${y}</a>`;
  return `<header class="ust" id="ust"><div class="kap ust-ic">
  <a class="logo" href="index.html">${logo()}</a>
  <nav id="menu" aria-label="Ana menü">
    <a class="menu-kapat" href="#ust">Kapat</a>
    <details name="menu"><summary${ic(S.urunler.flatMap(g => g[1]))}>Ürünler</summary><div class="panel"><div class="kap urun-panel">
${S.urunler.map(([g, l]) => `      <div><p>${g}</p><ul>${l.map(li).join('')}</ul></div>`).join('\n')}
      ${resim('01-kasa-dar', 'Satış ekranına bakın', 'satis-ekrani.html')}
      <a class="hepsi-bag" href="ozellikler.html">Bütün özelliklerin listesi</a>
    </div></div></details>
    <details name="menu"><summary${ic(S.isletme)}>İşletmeniz</summary><div class="panel"><div class="kap dar-panel"><ul>${S.isletme.map(li).join('')}</ul>${resim('salon', 'Restoranda bir akşam', 'restoran.html')}</div></div></details>
    ${d(bul('baglantilar'))}${d(bul('cihazlar'))}${d(bul('fiyatlar'))}
    <details name="menu"><summary${/^yardim-/.test(a) ? ' class="burada"' : ic(S.destek)}>Destek</summary><div class="panel"><div class="kap dar-panel"><ul>${S.destek.map(li).join('')}</ul>${resim('08-asistan', 'İlk gün yapılacaklar', 'kurulum.html')}</div></div></details>
    <div class="gorunum menu-gorunum" hidden>${gorunum('gorunum-menu')}</div>
    <p class="menu-alt"><a class="dug" href="${D.kayit}">14 gün ücretsiz deneyin</a><a class="bag" href="${D.giris}">Giriş</a></p>
  </nav>
  <div class="hesap-bag"><details class="gorunum" hidden><summary aria-label="Görünüm" title="Görünüm"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 2.75a7.25 7.25 0 0 1 0 14.5z" fill="currentColor"/></svg></summary>${gorunum('gorunum-ust')}</details><a class="giris-bag" href="${D.giris}">Giriş</a><a class="dug kisa" href="${D.kayit}"><span class="uzun">14 gün ücretsiz deneyin</span><span class="kisaca">Ücretsiz deneyin</span></a><a class="menu-ac" href="#menu">Menü</a></div>
</div></header>`;
}
function alt() {
  const l = a => a.map(([x, y]) => `<li><a href="${x}.html">${y}</a></li>`).join(''), g = (b, ic) => `    <div><h2>${b}</h2><ul>${ic}</ul></div>`, x = (h, y) => `<li><a href="${h}">${y}</a></li>`;
  return `<footer class="alt"><nav class="kap" aria-label="Alt menü"><div class="alt-ic">
${S.urunler.map(([b, a]) => g(b, l(a))).join('\n')}
${g('İşletmeniz', l(S.isletme))}
${g('Destek', l(S.destek) + x(D.destek, 'Destek talebi açın'))}
${g('Roof POS', l(['fiyatlar', 'baglantilar', 'cihazlar', 'ozellikler', 'gelistirici'].map(bul)))}
${g('Hesabınız', x(D.kayit, '14 gün ücretsiz deneyin') + x(D.giris, 'Panel girişi') + x(D.kasa, 'Kasayı aç') + x(GOSTER, 'Canlı göstermemizi isteyin'))}
  </div><div class="alt-son"><a class="logo" href="index.html">${logo(' loading="lazy"')}</a><address><a href="mailto:destek@roofpos.com">destek@roofpos.com</a><span>${ADRES}</span></address>
    <ul><li>© 2026 Roof POS</li>${x(D.kosul, 'Kullanım Koşulları')}${x(D.kvkk, 'KVKK Aydınlatma Metni')}</ul></div></nav></footer>`;
}
const GOSTER = `mailto:${POSTA}?subject=${encodeURIComponent('Roof POS canlı gösterim')}`;
const etiket = {
  resim: (ad, a, boy, sinif) => img(ad, a, boy, sinif), ekran: (ad, a, boy, sinif) => img(ad, a, boy, 'ekran' + (sinif ? ' ' + sinif : '')),
  kayit: y => `<a class="dug" href="${D.kayit}">${y || '14 gün ücretsiz deneyin'}</a>`,
  /* {{varsa AD | ...}}: {{ekran}} ile aynı, ama görüntüsü daha çekilmemişse hiçbir şey yazmaz. Yerine çizim konmaz; eksikler kurulumda sayılır. */
  varsa: (ad, ...p) => olcu[ad] ? etiket.ekran(ad, ...p) : (bekleyen.add(ad), ''),
  goster: () => `<a class="bag" href="${GOSTER}">Canlı göstermemizi isteyin</a>`,
  /* {{yaz Yazı | sınıf | konu}}: destek adresine yazdırır. */
  yaz: (y, sinif, konu) => `<a${sinif ? ` class="${sinif}"` : ''} href="mailto:${POSTA}?subject=${encodeURIComponent(konu || 'Roof POS fiyatı')}"${sinif === 'tut' ? ` aria-label="${esc(y)}, ${esc(konu)}"` : ''}>${y}</a>`,
  /* {{magaza}}: iki indirme düğmesi. site.cjs içinde adresler boşken hiçbir şey yazmaz. */
  magaza: () => S.magazada ? `<p class="eylem magaza">${MAGAZA.map(([ad, y]) => `<a class="cizgili" href="${esc(S.magaza[ad])}">${y}</a>`).join('')}</p>` : '',
  dis: a => { if (!D[a]) throw Error('Dış bağlantı yok: ' + a); return D[a]; },
  ilgili: (baslik, ...l) => `<nav class="kap ilgili" aria-label="${esc(baslik)}"><h2>${baslik}</h2><ul>${l.map(a => { const x = bul(a); if (!x) throw Error('Sayfa yok: ' + a); return `<li><a href="${x[0]}.html">${x[1]}<small>${x[2]}</small></a></li>`; }).join('')}</ul></nav>`,
};
/* Sayfa bağlantıları .html ile yazılır; yayında uzantısız, varlıklar özetli klasörden verilir. */
const adres = u => u.replace(/^index\.html(?=$|[#?])/, '/').replace(/^([\w-]+)\.html(?=$|[#?])/, '/$1').replace(/^(foto|gorsel|ekran|logo|font)\/|^([\w-]+\.(?:css|js))$/, (m) => `/varlik/${OZET}/${m}`);
const yayinla = h => h.replace(/\b(href|src)="([^"]+)"/g, (_, n, u) => `${n}="${/^(https?:|mailto:|data:|#|\/)/.test(u) ? u : adres(u)}"`)
  .replace(/\bsrcset="([^"]+)"/g, (_, l) => `srcset="${l.split(', ').map(x => adres(x)).join(', ')}"`);
/* Yeni hesap açma kapalıysa hiçbir düğme kayıt sayfasına gitmez: aynı düğme destek adresine yazdırır. */
const POSTAYLA = `mailto:${POSTA}?subject=${encodeURIComponent('Roof POS hesabı')}`;
const kayitsiz = h => h.replace(/<a\b([^>]*?)href="https:\/\/app\.roofpos\.com\/kayit[^"]*"([^>]*)>([\s\S]*?)<\/a>/g, (_, a, b, ic) =>
  `<a${a}href="${POSTAYLA}"${b}>${ic.includes('class="kisaca"') ? '<span class="uzun">Hesap için bize yazın</span><span class="kisaca">Bize yazın</span>' : 'Hesap için bize yazın'}</a>`)
  .replace('<main id="icerik">', `<p class="kap kayit-kapali">Yeni hesap açma şu an kapalı. Roof POS’u denemek isterseniz <a href="${POSTAYLA}">${POSTA}</a> adresine yazın.</p>\n$&`);

function kur(a, ham = fs.readFileSync(`${K}/kaynak/${a}.html`, 'utf8')) {
  ham = sec(ham, secim);
  const m = ham.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/); if (!m) throw Error(a + ': künye yok');
  const k = Object.fromEntries(m[1].split('\n').map(s => { const i = s.indexOf(':'); return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; }));
  if (!k.baslik || !k.aciklama) throw Error(a + ': baslik ve aciklama gerekli');
  let ilk = true; // sayfanın ilk görseli beklemeden yüklenir
  const govde = m[2].trim().replace(/\{\{([\s\S]+?)\}\}/g, (_, s) => {
    const p = s.split('|').map(t => t.trim()), [ad, ...bas] = p[0].split(/\s+/); if (!etiket[ad]) throw Error(`${a}: bilinmeyen etiket ${ad}`);
    let c = etiket[ad](...(ad === 'ilgili' ? [p[1], ...p[2].split(/\s+/)] : [bas.join(' '), ...p.slice(1)]));
    if (/^(resim|ekran|varsa)$/.test(ad) && c && ilk) { ilk = false; if (!c.includes('koyuda')) c = c.replace('loading="lazy"', 'fetchpriority="high"'); } // iki sürüm varsa tembel kalır, yoksa ikisi de iner
    return c;
  });
  const h = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(k.baslik)}</title>
<meta name="description" content="${esc(k.aciklama)}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme:light)">
<meta name="theme-color" content="#10191d" media="(prefers-color-scheme:dark)">
<script src="tema.js"></script>
${a === '404' ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${sayfaAdresi(a)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Roof POS">
<meta property="og:locale" content="tr_TR">
<meta property="og:title" content="${esc(k.baslik)}">
<meta property="og:description" content="${esc(k.aciklama)}">
<meta property="og:url" content="${sayfaAdresi(a)}">
<meta property="og:image" content="${KOK}/varlik/${OZET}/gorsel/01-kasa-genis-1200.webp">
<meta name="twitter:card" content="summary_large_image">`}
<link rel="icon" href="logo/favicon-32.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="logo/apple-touch-icon-180.png">
<link rel="stylesheet" href="stil.css">${fs.existsSync(`${K}/kaynak/${a}.css`) ? `\n<style>\n${sec(fs.readFileSync(`${K}/kaynak/${a}.css`, 'utf8'), secim).trim()}\n</style>` : ''}
</head>
<body>
<a class="atla" href="#icerik">İçeriğe geç</a>
${ust(a)}
<main id="icerik">
${govde}
</main>
${alt()}
<script src="menu.js"></script>
${FIYAT ? '<script src="site.js"></script>' : ''}${(k.betik || '').split(/\s+/).filter(Boolean).map(b => `\n<script src="${b}"></script>`).join('')}
</body>
</html>
`;
  sayfalar[a] = h; denetle(a, h, m[2]);
}
function denetle(a, h, ham) {
  const u = x => uyari.push(`${hal}/${a}: ${x}`), yazi = h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
  if (/[—–]/.test(yazi)) u('uzun çizgi var'); if (a !== 'kullanim-kosullari' && /\p{Extended_Pictographic}/u.test(yazi.replace(/©/g, ''))) u('emoji var');
  if ((ham.match(/<h1/g) || []).length !== 1) u('tam bir h1 olmalı'); if (/<img(?![^>]*alt=)/.test(h)) u('alt metni yok');
  for (const [, id] of ham.matchAll(/aria-labelledby="([^"]+)"/g)) if (!ham.includes(`id="${id}"`)) u('aria-labelledby karşılığı yok: ' + id);
  const ids = [...h.matchAll(/ id="([^"]+)"/g)].map(x => x[1]); ids.filter((x, i) => ids.indexOf(x) !== i).forEach(x => u('id iki kez: ' + x));
}
/* Bütün sayfalar kurulduktan sonra: her bağlantının karşılığı dosya ya da bölüm olarak var mı? */
function baglantilariDenetle() {
  for (const [a, h] of Object.entries(sayfalar)) for (const y of [...h.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(x => x[1]).concat([...h.matchAll(/\bsrcset="([^"]+)"/g)].flatMap(x => x[1].split(', ').map(p => p.split(' ')[0])))) {
    if (/^(mailto:|data:)/.test(y) || (S.magazada && Object.values(S.magaza).includes(y.replace(/&amp;/g, '&'))) || /^https:\/\/((app|pos)\.)?roofpos\.com(\/|$)/.test(y) || (a === 'kullanim-kosullari' && /^https:\/\/(www\.flickr\.com|creativecommons\.org)\//.test(y))) continue;
    const [, d, c] = y.replace(/&amp;/g, '&').match(/^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/), s = d ? d.replace(/\.html$/, '') : a;
    if (/^(https?:)?\/\//.test(y)) uyari.push(`${a}: dış adres ${y}`);
    else if (s in sayfalar ? c && !sayfalar[s].includes(`id="${c}"`) : !dosyalar.includes(d)) uyari.push(`${a}: karşılığı yok ${y}`);
  }
}

/* Yasal metinlerin tek kaynağı uygulamadaki dosyadır; burada yalnız sitenin düzeninde gösterilir. */
const { TERMS, PRIVACY_NOTICE, LEGAL_VERSION } = (() => {
  const js = require('module').stripTypeScriptTypes(fs.readFileSync(K + '/../web/src/pages/legal/texts.ts', 'utf8')).replace(/^export /gm, '');
  return new Function(js + '\nreturn { TERMS, PRIVACY_NOTICE, LEGAL_VERSION };')();
})();
const TASLAK = 'Bu metin henüz avukat incelemesinden geçmedi; köşeli parantezli yerler şirket bilgileriyle doldurulacak. Yayına alınmadan önce güncellenecek.';
/* Şirket kurulmadan doldurulamayan yerler ([ŞİRKET UNVANI], [90] gün, [AVUKAT: ...]) durdukça taslak yayımlanmaz, yerinde kısa bir ara metin durur. */
const YASAL_BOS = [TERMS, PRIVACY_NOTICE].some(d => d.sections.some(s => [s.heading, ...s.paragraphs].some(p => /\[[^\]]*\]/.test(p))));
const DENEME = ['Deneme ortamı', 'Şu an açık olan bir deneme ortamıdır. Ekranları gezmek ve örnek bilgilerle denemek içindir. Gerçek müşteri bilgisi girilmez.'];
const ARA = {
  [TERMS.path]: [['Koşullar şirket kurulunca yayımlanacak', 'Roof POS’un şirketi kuruluş aşamasında. Kullanım koşulları şirket kurulunca bu sayfada yayımlanacak.'], DENEME],
  [PRIVACY_NOTICE.path]: [['Aydınlatma metni şirket kurulunca yayımlanacak', 'Roof POS’un şirketi kuruluş aşamasında. Kişisel verilerle ilgili aydınlatma metni şirket kurulunca bu sayfada yayımlanacak.'],
    ['Bu sitede', 'Bu tanıtım sitesinde bilgi bırakacağınız bir form, çerez ya da ziyaret ölçümü yok. Arama kutusuna ve hesaplama sayfalarına yazdıklarınız tarayıcınızda kalır, bize gönderilmez.', 'Üst menüden Açık ya da Koyu görünümü seçerseniz bu tercih yalnız tarayıcınızda saklanır, bize gönderilmez. Sistem’i seçince silinir.', 'Sunucu, açılan sayfaların teknik kaydını tutar. Bu kayıtta IP adresiniz de bulunur.'],
    ['Bize yazarsanız', 'E-posta adresinizi yalnız size yanıt vermek için kullanırız.'], DENEME],
};
const araMetin = (d, aciklama, ek = '') => `---\nbaslik: ${d.title} | Roof POS\naciklama: ${aciklama}\n---
<article class="kap yasal"><h1>${d.title}</h1>
${ARA[d.path].map(([b, ...p]) => `<section><h2>${b}</h2>${p.map(x => `<p>${x}</p>`).join('')}</section>`).join('\n')}
<section><h2>İletişim</h2><p><a href="mailto:${POSTA}">${POSTA}</a></p><p>${ADRES}</p></section>
${ek}</article>`;
const yasal = (d, aciklama, ek = '') => YASAL_BOS ? araMetin(d, d === TERMS ? 'Roof POS kullanım koşulları şirket kurulunca bu sayfada yayımlanacak. Şu an deneme ortamı açık.' : 'Roof POS aydınlatma metni şirket kurulunca bu sayfada yayımlanacak. Bu sitede form, çerez ve ziyaret ölçümü yok.', ek) : `---\nbaslik: ${d.title} | Roof POS\naciklama: ${aciklama}\n---
<article class="kap yasal"><h1>${d.title}</h1><p class="not"><b>TASLAK.</b> ${TASLAK}</p><p class="not">Sürüm: ${LEGAL_VERSION}</p>
${d.sections.map(s => `<section><h2>${esc(s.heading)}</h2>${s.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}</section>`).join('\n')}
${ek}</article>`;
/* CC BY 2.0: eser adı, yazar, kaynak, lisans ve yapılan değişiklik yazılmak zorunda. Kayıtlar: foto-kaynak.json ve urun-foto/LISANS.md. */
function atiflar() {
  const urun = fs.readFileSync(K + '/urun-foto/LISANS.md', 'utf8').split('\n').filter(s => /^\| .*\.webp \|/.test(s)).map(s => s.split(' | ').map(x => x.replace(/^\| /, '').trim()));
  const site = JSON.parse(fs.readFileSync(K + '/foto-kaynak.json', 'utf8')), n = fs.readdirSync(K + '/urun-foto').filter(f => f.endsWith('.webp')).length;
  if (urun.length !== n) uyari.push(`${n} ürün fotoğrafı, ${urun.length} kaynak kaydı var`);
  for (const f of fs.readdirSync(K + '/dosya/foto')) if (!site.some(x => x.dosya.includes(f.replace(/-\d+\.webp$/, '')))) uyari.push('fotoğraf kaynağı yok: ' + f);
  const li = (eser, kisi, sayfa, ek) => `<li><a href="${esc(sayfa)}">${esc(eser)}</a>, ${esc(kisi)}. ${esc(ek)}</li>`;
  return `<section id="fotograflar"><h2>Fotoğraf kaynakları</h2><p>Sitedeki aşağıdaki fotoğraflar <a href="https://creativecommons.org/licenses/by/2.0/">Creative Commons Atıf 2.0 (CC BY 2.0)</a> lisansıyla kullanılır.</p>
<ul>${site.map(x => li(x.eser, x.yazar, x.sayfa, x.degisiklik + '.')).join('')}</ul>
<details><summary>Ekran görüntülerindeki ürün fotoğrafları</summary><p>Hepsi aynı lisansladır. Kare kırpıldı, küçültüldü, parlaklık ve renkleri ayarlandı.</p>
<ul>${urun.map(s => li(s[2], s[3].replace(/^\[(.*)\]\(.*\)$/, '$1'), s[5], s[0] + '.')).join('')}</ul></details>
<p>Sitenin yazı tipi Onest, <a href="font/Onest-OFL.txt">SIL Açık Yazı Tipi Lisansı</a> ile kullanılır.</p></section>`;
}

const uygulama = S.uygulama.flatMap(x => [x, x + '/*']).join(' '), oncelik = a => a === 'index' ? '1.0' : a === 'fiyatlar' ? '0.9' : /^(kullanim|kvkk)/.test(a) ? '0.3' : '0.7';
const sayfaAdresi = a => KOK + (a === 'index' ? '/' : '/' + a);
/* Arama verisi iki hal için ayrı üretilir; sonuçlar da uzantısız adrese gider. */
const HAL = { acik: { fiyat: FIYAT, kayit: true, metin: !YASAL_BOS, magaza: S.magazada }, kapali: { fiyat: FIYAT, kayit: false, metin: !YASAL_BOS, magaza: S.magazada } }, uretilen = {};
for (const [f, s] of [['destek-veri.js', HAL.acik], ['destek-veri-kapali.js', HAL.kapali]]) { const y = arama(s); uretilen[f] = y.js.replace(/"u":"([\w-]+)\.html/g, '"u":"/$1'); if (!y.listeGuncel) uyari.push('Yardım konu listesi eski. Çalıştırın: node apps/site/arama.cjs'); }
/* Hesaplayıcı fiyat gizliyken yayımlanmaz. */
const dosyalar = fs.readdirSync(K + '/dosya', { recursive: true }).filter(f => fs.statSync(`${K}/dosya/${f}`).isFile() && (FIYAT || !/^(fiyat|site)\.js$/.test(f))).concat(Object.keys(uretilen)).sort();
const dosyaOku = f => uretilen[f] ?? fs.readFileSync(`${K}/dosya/${f}`);
const OZET = dosyalar.reduce((o, f) => o.update(f + '\0').update(dosyaOku(f)), createHash('sha256')).digest('hex').slice(0, 12);

const kurulan = {}, atif = atiflar(); let hal, secim, sayfalar;
for ([hal, secim] of Object.entries(HAL)) {
  sayfalar = kurulan[hal] = {};
  fs.readdirSync(K + '/kaynak').filter(f => f.endsWith('.html')).forEach(f => kur(f.slice(0, -5)));
  kur('kullanim-kosullari', yasal(TERMS, 'Roof POS hizmetinin kullanım koşulları.', atif));
  kur('kvkk', yasal(PRIVACY_NOTICE, 'Roof POS kişisel verileri nasıl işler, haklarınız nelerdir.'));
  baglantilariDenetle();
}
if (uyari.length) { console.error('Site kurulmadı:\n  ' + [...new Set(uyari)].join('\n  ')); process.exit(1); }

const yaz = (f, v) => { const h = `${CIKTI}/${f}`; fs.mkdirSync(yol.dirname(h), { recursive: true }); fs.writeFileSync(h, v); };
for (const f of dosyalar) yaz(`varlik/${OZET}/${f}`, dosyaOku(f));
const adlar = Object.keys(sayfalar).filter(a => a !== '404'), kural = fs.readFileSync(K + '/kurallar.caddy', 'utf8');
const doldur = (s, d) => s.replace(/@@(\w+)@@/g, (_, x) => { if (!(x in d)) throw Error('Kuralda bilinmeyen ad: ' + x); return d[x]; });
/* 302: anahtar kapatılınca eski sayfalar geri gelir, tarayıcı yönlendirmeyi kalıcı saymamalı. */
const eskiler = [...Object.entries(S.eski), ...S.kalan.map(e => [e, e])].map(([e, y], i) => {
  const m = (ad, q) => `@site_eski${i}${ad} {\n\thost roofpos.com\n\tpath ${e} ${e}/\n${e === y ? `\tnot path_regexp ^${e}/?$\n` : ''}\texpression \`{query} ${q} ""\`\n}\n`, [d, c] = y.split('#');
  return `${m('', '==')}redir @site_eski${i} ${y} 302\n${m('s', '!=')}redir @site_eski${i}s ${d}?{query}${c ? '#' + c : ''} 302`;
}).concat(Object.entries(S.kasa).map(([e, y], i) => `@site_kasa${i} {\n\thost roofpos.com\n\tpath ${e}\n}\nredir @site_kasa${i} ${y} 302`)).join('\n');
for (const hal of Object.keys(HAL)) {
  for (const [a, h] of Object.entries(kurulan[hal])) yaz(`${hal}/${a}.html`, yayinla(hal === 'kapali' ? kayitsiz(h) : h));
  yaz(`${hal}/robots.txt`, `User-agent: *\nAllow: /\n${S.taranmaz.map(x => `Disallow: ${x}\n`).join('')}Sitemap: ${KOK}/sitemap.xml\n`);
  yaz(`${hal}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${adlar.map(a => `<url><loc>${sayfaAdresi(a)}</loc><priority>${oncelik(a)}</priority></url>\n`).join('')}</urlset>\n`);
  yaz(`${hal}/sw.js`, doldur(fs.readFileSync(K + '/sw.js', 'utf8'), { UYGULAMA: JSON.stringify(S.uygulama) }));
  // Boş MARKETING_SITE yalnız kayıt kapalıyken siteyi açar (deneme kurulumu). Kapatmak için MARKETING_SITE=kapali yazılır.
  for (const ad of hal === 'acik' ? ['acik-'] : ['acik-kapali', '-kapali']) yaz(`kurallar/${ad}.caddy`, doldur(kural, { HAL: hal, UYGULAMA: uygulama, SAYFALAR: adlar.filter(a => a !== 'index').join('|'), ESKI: eskiler }));
}
console.log(`${adlar.length} sayfa kuruldu.${bekleyen.size ? ` Çekimi bekleyen ekranlar: ${[...bekleyen].join(', ')}` : ''}`);
