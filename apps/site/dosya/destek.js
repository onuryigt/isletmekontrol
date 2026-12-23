'use strict';
/* Destek merkezindeki arama. Yazılar destek-veri.js içinde gelir, ağa istek gitmez. ara() saf işlevdir. */
const sade = t => String(t).replace(/[İIı]/g, 'i').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const BOS = new Set('ve veya ya da de bir bu su o ne nasil neden icin ile mi mu nerede nereden gibi ama icinde yapilir yaparim yapmak istiyorum olur olmuyor almak alinir alirim'.split(' '));
// Türkçe ekler: "yazıcım" yazıldığında "yazıcı" da bulunsun diye uzun kelimenin başı yeter
const kok = k => k.length < 5 ? k : k.slice(0, Math.min(6, Math.max(4, Math.ceil(k.length * .65))));
function ara(soru, veri) {
  const hepsi = sade(soru).split(' ').filter(k => k.length > 1 || /\d/.test(k)), dolu = hepsi.filter(k => !BOS.has(k)), kel = dolu.length ? dolu : hepsi;
  if (!kel.length) return [];
  // "pinimi" yazıldığında kısa "pin" de bulunur: metindeki kelime sorudakinin başıysa sayılır
  // Üç harfli kelimede kalan parça Türkçe ek olmalı: "pinimi" pin sayılır, "yazarkasa" yaz sayılmaz
  const EK = /^(l[ae]r)?[iu]?[mn]?[iu]?z?([dtn]?[ae]n?)?$/, basi = (w, k) => k.startsWith(w) && (w.length > 3 || (w.length === 3 && EK.test(k.slice(3))));
  const puan = (metin, k, tam, yari) => { const m = ' ' + metin; return m.includes(' ' + k) ? tam : m.includes(' ' + kok(k)) || metin.split(' ').some(w => !BOS.has(w) && basi(w, k)) ? yari : 0; };
  return veri.map((y, i) => {
    const s = y.s || (y.s = [sade(y.b), sade(y.a + ' ' + y.k), sade(y.t)]); let p = 0, n = 0;
    for (const k of kel) { const x = Math.max(puan(s[0], k, 12, 8), puan(s[1], k, 9, 5), puan(s[2], k, 3, 1)); if (x) n++; p += x; }
    if (n === kel.length && kel.length > 1 && s.some(m => m.includes(kel.join(' ')))) p += 6;
    return { y, i, n, p };
  }).filter(r => r.n && r.n * 3 >= kel.length * 2).sort((a, b) => b.p + b.n * 4 - a.p - a.n * 4 || a.i - b.i).map(r => r.y);
}
if (typeof module !== 'undefined') module.exports = { sade, ara };
else (() => {
  const form = document.querySelector('.ara form'), kutu = document.querySelector('#soru'), durum = document.querySelector('#ara-durum'), liste = document.querySelector('#sonuc'), veri = window.YARDIM;
  if (!form || !veri) return; // betik ya da veri gelmezse konu listesi sayfada durur
  const oge = (ad, yazi) => { const e = document.createElement(ad); e.textContent = yazi; return e; };
  function ciz() {
    const soru = kutu.value.trim(), kisa = sade(soru).length < 2; liste.replaceChildren(); durum.replaceChildren();
    if (kisa) return;
    const b = ara(soru, veri), ilk = b.slice(0, 7);
    if (!b.length) {
      const konu = oge('a', 'konu listesine bakın'), talep = oge('a', 'destek talebi açın'); konu.href = '#konular'; talep.href = '#yazin';
      durum.append(`“${soru}” için yazı bulamadık. Tek kelimeyle deneyin, örneğin yazıcı ya da iade. İsterseniz `, konu, ' ya da ', talep, '.'); return;
    }
    durum.textContent = b.length > ilk.length ? `${b.length} yazı bulundu, en yakın ${ilk.length} tanesi aşağıda.` : `${b.length} yazı bulundu.`;
    liste.append(...ilk.map(y => { const li = document.createElement('li'), a = document.createElement('a'); a.href = y.u.replace(/^\/destek(?=#)/, ''); a.append(oge('span', y.b), oge('small', `${y.k}. ${y.o}`)); li.append(a); return li; }));
  }
  form.hidden = durum.hidden = false;
  form.addEventListener('submit', e => { e.preventDefault(); ciz(); const a = liste.querySelector('a'); if (a) a.focus(); });
  kutu.addEventListener('input', ciz);
  const gelen = new URLSearchParams(location.search).get('ara'); if (gelen) kutu.value = gelen;
  if (kutu.value) ciz();
})();
