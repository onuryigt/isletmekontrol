'use strict';
// Mutfak, gün sonu ve panel sayfalarının ortak işleri. Ürün ve fiyat menu.js'ten, simge ikon.js'ten gelir.
const $ = s => document.querySelector(s);
const kac = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const tl = n => (n < 0 ? '−' : '') + '₺' + Math.abs(n).toLocaleString('tr-TR', {minimumFractionDigits:2, maximumFractionDigits:2});
const kisaTl = n => Number.isInteger(n) ? (n < 0 ? '−' : '') + '₺' + Math.abs(n).toLocaleString('tr-TR') : tl(n);
const d = (e, v, ic, sinif='', ek='') => `<button data-is="${e}" data-v="${kac(v ?? '')}" class="${sinif}" ${ek}>${ic}</button>`;
const sayfaQ = new URLSearchParams(location.search);
if (sayfaQ.get('tema') === 'koyu') document.documentElement.dataset.tema = 'koyu';
const TARIH = new Date().toLocaleDateString('tr-TR', {day:'numeric', month:'long', weekday:'long'});
// Kasadan gelindiyse açık hesaplar burada durur; dönüşte kasa aynı yerden sürer.
let KASA = null; try { KASA = JSON.parse(sessionStorage.getItem('roof'))?.S || null; } catch {}
const masaAd = id => /^T/.test(id) ? 'Teras ' + id.slice(1) : id === 'hizli' ? 'Hızlı satış' : 'Masa ' + id;
const is = {kasa(m) { location.href = 'index.html' + (m ? '?masa=' + m : ''); }};
document.addEventListener('click', ev => { const b = ev.target.closest('[data-is]'); if (b && !b.disabled) is[b.dataset.is](b.dataset.v, ev, b); });
setInterval(() => { const s = $('#saat'); if (s) s.textContent = new Date().toLocaleTimeString('tr-TR', {hour:'2-digit', minute:'2-digit'}); }, 1e4);
const saat = () => `<span id="saat">${new Date().toLocaleTimeString('tr-TR', {hour:'2-digit', minute:'2-digit'})}</span>`;
const kasayaDon = (ad='Kasa') => d('kasa','', ik('geri') + `<span>${ad}</span>`, 'don', 'aria-label="Kasaya dön"');
