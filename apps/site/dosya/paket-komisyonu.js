'use strict';
/* Paket komisyonu. hesapla() saf işlevdir, _is/hesap-dene.cjs bunu sınar. Hiçbir platformun oranı burada yazmaz, veri gönderilmez.
   Sonuç KDV hariçtir. Komisyonun KDV'si indirilecek KDV olduğu için gider sayılmaz, yalnız hesaba yatan tutardan düşer. */
const sayi = t => { // "1.250,50" "1250.50" "45" okur; boş 0, okunamayan NaN
  t = String(t).replace(/[₺%\s]/g, ''); if (!t) return 0;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^\d*\.?\d*$/.test(t) && /\d/.test(t) ? +t : NaN;
};
function hesapla({tutar, indirim, oran, taban, malzeme, ambalaj, kuryeP, kuryeT, kdv, kkdv}) {
  const k = 1 + kdv / 100, c = oran / 100, mal = malzeme + ambalaj, odenen = tutar - indirim, sonra = taban === 'sonra';
  const komisyon = (sonra ? odenen : tutar) * c, pNet = odenen / k, tNet = tutar / k;
  const pKalan = pNet - komisyon - kuryeP - mal, tKalan = tNet - kuryeT - mal, bolen = 1 / k - c;
  // (P - indirim)/k - c*P(ya da P - indirim) - kuryeP - mal = tKalan eşitliğinden P
  const esit = bolen > 0 ? (tKalan + kuryeP + mal + indirim / k - (sonra ? c * indirim : 0)) / bolen : null;
  return {pNet, tNet, mal, komisyon, pKalan, tKalan, yatan: odenen - komisyon * (1 + kkdv / 100), esit};
}
if (typeof module !== 'undefined') module.exports = {sayi, hesapla};
else (() => {
  const s = q => document.querySelector(q), alan = ['tutar', 'indirim', 'oran', 'malzeme', 'ambalaj', 'kuryeP', 'kuryeT', 'kdv', 'kkdv', 'adet'];
  const tl = n => (n < 0 ? '−' : '') + '₺' + Math.abs(n).toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const tam = n => '₺' + Math.round(Math.abs(n)).toLocaleString('tr-TR');
  function ciz() {
    const g = {taban: s('#taban').value}, yuz = ['oran', 'kdv', 'kkdv']; let hata = false;
    for (const a of alan) { const n = sayi(s('#' + a).value), iyi = Number.isFinite(n) && !(yuz.includes(a) && n >= 100); s('#' + a).setAttribute('aria-invalid', String(!iyi)); if (!iyi) hata = true; g[a] = iyi ? n : NaN; }
    if (g.indirim > g.tutar) { s('#indirim').setAttribute('aria-invalid', 'true'); hata = true; }
    const var_ = s('#oran').value.trim() !== '', h = hesapla(g), y = (id, n) => s(id).textContent = Number.isFinite(n) ? tl(n) : 'Yok';
    y('#p-net', h.pNet); y('#t-net', h.tNet); y('#p-kur', g.kuryeP); y('#t-kur', g.kuryeT); y('#p-mal', h.mal); y('#t-mal', h.mal); y('#t-kalan', h.tKalan);
    if (var_) { y('#p-kom', h.komisyon); y('#p-kalan', h.pKalan); } else s('#p-kom').textContent = s('#p-kalan').textContent = 'Oran yok';
    s('#p-ek').hidden = !var_ || hata;
    if (var_ && !hata) { y('#p-yatan', h.yatan); s('#p-esit').textContent = h.esit === null || h.esit < 0 ? 'Bulunamaz' : tl(h.esit); }
    const f = Math.round((h.tKalan - h.pKalan) * 100) / 100;
    s('#p-not').textContent = hata ? 'Kırmızı çerçeveli kutuya geçerli bir sayı yazın. Yüzdeler 100’den küçük, indirim sipariş tutarından az olmalı.'
      : !var_ ? 'Komisyon oranını yazınca platform sütunu dolar.'
      : f === 0 ? 'İki siparişten de aynı para kalıyor.'
      : `${f > 0 ? 'Telefon' : 'Platform'} siparişinden ${tl(Math.abs(f))} daha çok kalıyor.` + (g.adet > 0 ? ` Ayda ${g.adet.toLocaleString('tr-TR')} siparişte fark ${tam(f * g.adet)}.` : '');
  }
  s('#paket').addEventListener('input', ciz); s('#paket').addEventListener('submit', e => e.preventDefault()); ciz();
})();
