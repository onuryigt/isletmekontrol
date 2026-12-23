'use strict';
/* Yemek maliyeti. hesapla() saf işlevdir, _is/hesap-dene.cjs bunu sınar. Hiçbir veri gönderilmez, saklanmaz. */
const sayi = t => { // "1.250,50" "1250.50" "45" okur; boş 0, okunamayan NaN
  t = String(t).replace(/[₺%\s]/g, ''); if (!t) return 0;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^\d*\.?\d*$/.test(t) && /\d/.test(t) ? +t : NaN;
};
// fiyat: kg, litre ya da adet fiyatı. bol: miktarı o birime çeviren sayı (gram ve ml için 1000). fire: yüzde
const satirTutar = ({fiyat, bol, miktar, fire}) => fiyat * miktar / bol / (1 - fire / 100);
function hesapla({satirlar, porsiyon, satis, kdv, hedef}) {
  const maliyet = satirlar.reduce((t, s) => t + satirTutar(s), 0) / porsiyon, net = satis / (1 + kdv / 100);
  return {maliyet, net, kalan: net - maliyet, oran: net > 0 ? maliyet / net * 100 : null, oneri: hedef > 0 ? maliyet / (hedef / 100) * (1 + kdv / 100) : null};
}
if (typeof module !== 'undefined') module.exports = {sayi, satirTutar, hesapla};
else (() => {
  const s = q => document.querySelector(q), kap = s('#malz'), ilk = kap.children[0].cloneNode(true);
  const tl = n => (n < 0 ? '−' : '') + '₺' + Math.abs(n).toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const yuzde = n => '%' + n.toLocaleString('tr-TR', {maximumFractionDigits: 1});
  // geçersiz alan işaretlenir, hesap 0 ile bozulmaz: sonuç "Yok" olur
  const oku = (e, tamam) => { const n = sayi(e.value), iyi = Number.isFinite(n) && tamam(n); e.setAttribute('aria-invalid', String(!iyi)); return iyi ? n : NaN; };
  function ciz() {
    const satirlar = [...kap.children].map((f, i) => {
      const a = k => f.querySelector(`[data-a=${k}]`), birim = a('birim').value, r = {fiyat: oku(a('fiyat'), n => n >= 0), bol: birim === '1' ? 1 : 1000, miktar: oku(a('miktar'), n => n >= 0), fire: oku(a('fire'), n => n < 100)};
      const ol = birim === '1' ? 'adet' : birim.slice(4), t = satirTutar(r);
      f.querySelector('[data-olcu]').textContent = ol; a('miktar').title = ol;
      f.querySelector('legend').textContent = `${i + 1}. malzeme`; f.querySelector('button').setAttribute('aria-label', `${a('ad').value || (i + 1) + '. malzeme'} satırını sil`);
      f.querySelector('button').hidden = kap.children.length < 2; f.querySelector('output').textContent = Number.isFinite(t) ? tl(t) : 'Yok'; return r;
    });
    const g = {satirlar, porsiyon: oku(s('#porsiyon'), n => n > 0), satis: oku(s('#satis'), n => n >= 0), kdv: oku(s('#kdv'), n => n <= 100), hedef: oku(s('#hedef'), n => n > 0 && n <= 100)};
    const h = hesapla(g), y = (id, n, f) => s(id).textContent = n !== null && Number.isFinite(n) ? f(n) : 'Yok';
    y('#s-mal', h.maliyet, tl); y('#s-net', h.net, tl); y('#s-kalan', h.kalan, tl); y('#s-oran', h.oran, yuzde); y('#s-oneri', h.oneri, tl);
    s('#s-hedef-ad').textContent = Number.isFinite(g.hedef) ? `${yuzde(g.hedef)} pay için satış fiyatı` : 'Hedefe göre satış fiyatı';
    s('#s-not').textContent = document.querySelector('#yemek [aria-invalid=true]') ? 'Kırmızı çerçeveli kutuya geçerli bir sayı yazın. Kayıp 100’den küçük, porsiyon 0’dan büyük olmalı.'
      : !g.satis || !h.maliyet ? 'Malzemeleri ve menü fiyatını yazınca sonuç tamamlanır.' : h.kalan < 0 ? 'Bu fiyat malzemeyi karşılamıyor.'
      : h.oran > g.hedef ? 'Bu fiyatla malzemenin payı hedefinizin üstünde.' : 'Bu fiyatla hedefinizin altındasınız.';
  }
  function yeni() { const f = ilk.cloneNode(true); f.querySelectorAll('input').forEach(i => { i.value = i.dataset.a === 'fire' ? '0' : ''; }); f.querySelector('select').value = '1000g'; kap.append(f); ciz(); return f; }
  s('#yemek').addEventListener('input', ciz); s('#yemek').addEventListener('submit', e => e.preventDefault());
  s('.ekle').hidden = false;
  s('#ekle').addEventListener('click', () => yeni().querySelector('input').focus());
  s('#temizle').addEventListener('click', () => { kap.replaceChildren(); s('#satis').value = ''; s('#porsiyon').value = '1'; yeni().querySelector('input').focus(); });
  kap.addEventListener('click', e => { if (e.target.tagName !== 'BUTTON') return; const f = e.target.closest('fieldset'), y = f.nextElementSibling || f.previousElementSibling; f.remove(); y.querySelector('input').focus(); ciz(); });
  ciz();
})();
