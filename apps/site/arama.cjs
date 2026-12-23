'use strict';
/* Yardım yazılarından arama verisini ve destek merkezindeki konu listesini üretir.
     node apps/site/arama.cjs            dosya/destek-veri.js dosyasını ve kaynak/destek.html içindeki listeyi yeniler
     node apps/site/arama.cjs denetle    dosyalara dokunmaz, eskimişse hata verir
   Yardım yazısı: kaynak/yardim-*.html içinde <section class="grup" id="..." data-ara="eş anlamlılar"><h2>Başlık</h2>…
   kur.cjs'ten önce çalışmalıdır. */
const fs = require('fs'), K = __dirname, oku = a => fs.readFileSync(`${K}/kaynak/${a}.html`, 'utf8');
const KONU = ['yardim-kasa', 'yardim-yazici', 'yardim-gun-sonu', 'yardim-menu-stok', 'yardim-ekip', 'yardim-paket-qr'];
const metin = h => h.replace(/\{\{[^}]*\}\}/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(b|a|span)\b[^>]*>|<\/(b|a|span)>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const kes = t => { if (t.length <= 150) return t; const p = t.slice(0, 150); return p.slice(0, p.lastIndexOf(' ')).replace(/[.,:;]$/, '') + '…'; };
const veri = []; let liste = '';
const ekle = (u, b, k, ara, govde) => { const t = metin(govde); veri.push({ u, b, k, a: ara || '', o: kes(t), t }); };
const bolumler = h => [...h.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/g)].map(([, n, g]) => ({ id: (n.match(/\bid="([^"]+)"/) || [])[1], ara: (n.match(/data-ara="([^"]*)"/) || [])[1], h2: g.match(/<h2(?:[^>]*\bid="([^"]+)")?[^>]*>([\s\S]*?)<\/h2>/), g }));

for (const f of fs.readdirSync(K + '/kaynak')) if (/^yardim-.*\.html$/.test(f) && !KONU.includes(f.slice(0, -5))) throw Error(f + ' KONU listesinde yok');
for (const a of KONU) {
  const h = oku(a), konu = metin(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]), y = bolumler(h).filter(s => s.id && s.ara !== undefined);
  if (!y.length) throw Error(a + ': yazı yok');
  for (const s of y) ekle(`${a}.html#${s.id}`, metin(s.h2[2]), konu, s.ara, s.g.replace(s.h2[0], ''));
  liste += `    <div><h3><a href="${a}.html">${konu}</a></h3><ul>${y.map(s => `<li><a href="${a}.html#${s.id}">${metin(s.h2[2])}</a></li>`).join('')}</ul></div>\n`;
}
for (const s of bolumler(oku('destek'))) if (s.ara !== undefined) ekle('destek.html#' + s.id, metin(s.h2[2]), 'Destek merkezi', s.ara, s.g.replace(s.h2[0], ''));
for (const s of bolumler(oku('kurulum'))) if (s.h2 && s.h2[1] && !/yardim|kendi|soru/.test(s.h2[1])) ekle('kurulum.html#' + s.h2[1], metin(s.h2[2]), 'Kurulum', '', s.g.replace(s.h2[0], ''));
for (const s of bolumler(oku('sorular'))) for (const [, b, c] of s.g.matchAll(/<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)) ekle('sorular.html#' + s.id, metin(b), 'Sık sorulanlar', '', c);

// Kesinti sayfası ürün sayfasıdır, aranınca o da çıksın
const kes0 = oku('internet-kesintisi'), KES = { sonra: 'internet geldi bağlantı geldi bekleyen satışlar gönderim eşitleme', hazirlik: 'internet yedek bağlantı telefon paylaşım hazırlık' };
ekle('internet-kesintisi.html', metin(kes0.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]), 'İnternet', 'internet yok gitti kesildi kesinti bağlantı koptu wifi modem çevrimdışı', kes0.match(/<h1[\s\S]*?<\/h1>([\s\S]*?)<\/section>/)[1] + (kes0.match(/<section class="kap" aria-label="Kesintide[\s\S]*?<\/section>/) || [''])[0]);
for (const s of bolumler(kes0)) if (s.h2 && KES[s.h2[1]]) ekle('internet-kesintisi.html#' + s.h2[1], metin(s.h2[2]), 'İnternet', KES[s.h2[1]], s.g.replace(s.h2[0], ''));

const js = `/* apps/site/arama.cjs üretir, elle değiştirmeyin */\nwindow.YARDIM = ${JSON.stringify(veri).replace(/</g, '\\u003c').replace(/\},\{/g, '},\n{')};\n`;
const d = oku('destek'), yeni = d.replace(/(<!-- liste:[^>]*-->\n)[\s\S]*?(<!-- \/liste -->)/, (_, a, b) => a + liste + b);
if (process.argv[2] === 'denetle') {
  const eski = fs.existsSync(K + '/dosya/destek-veri.js') ? fs.readFileSync(K + '/dosya/destek-veri.js', 'utf8') : '';
  if (eski !== js || yeni !== d) { console.error('Arama verisi eski. Çalıştırın: node apps/site/arama.cjs'); process.exit(1); }
  console.log('Arama verisi güncel.');
} else { fs.writeFileSync(K + '/dosya/destek-veri.js', js); if (yeni !== d) fs.writeFileSync(K + '/kaynak/destek.html', yeni); console.log(`${veri.length} yazı arama verisine yazıldı.`); }
