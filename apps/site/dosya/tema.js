'use strict';
/* Görünüm: Sistem, Açık, Koyu. <head> içinde stilden önce çalışır, sayfa yanlış renkle açılmaz.
   Betik kapalıysa seçim görünmez, stil.css sistem ayarına uyar. Tercih yalnız bu tarayıcıda durur, Sistem seçilince silinir. */
(() => {
  const AD = 'roofpos-site-gorunum', kok = document.documentElement, RENK = { acik: '#ffffff', koyu: '#10191d' }, SEMA = { acik: 'light', koyu: 'dark', sistem: 'light dark' };
  const gecerli = v => v === 'acik' || v === 'koyu' ? v : 'sistem', oku = () => { try { return gecerli(localStorage.getItem(AD)); } catch { return 'sistem'; } };
  function uygula(v) {
    if (v === 'sistem') delete kok.dataset.tema; else kok.dataset.tema = v;
    document.querySelector('meta[name=color-scheme]').content = SEMA[v];
    document.querySelectorAll('meta[name=theme-color]').forEach(m => { m.content = RENK[v] || RENK[/dark/.test(m.media) ? 'koyu' : 'acik']; });
    document.querySelectorAll('[data-gorunum]').forEach(r => { r.checked = r.value === v; });
  }
  let secili = oku(); uygula(secili);
  const yenile = () => uygula(secili = oku());
  addEventListener('storage', e => { if (e.key === AD || e.key === null) yenile(); }); // başka sekmede değişti
  addEventListener('pageshow', e => { if (e.persisted) yenile(); }); // geri düğmesiyle dönülen sayfa
  document.addEventListener('change', e => {
    if (!e.target.matches('[data-gorunum]')) return; secili = gecerli(e.target.value);
    try { if (secili === 'sistem') localStorage.removeItem(AD); else localStorage.setItem(AD, secili); } catch { /* kayıt kapalıysa seçim bu sayfada geçerlidir */ }
    uygula(secili);
  });
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.gorunum').forEach(e => { e.hidden = false; }); uygula(secili);
    const d = document.querySelector('details.gorunum'), kapat = odak => { if (!d.open) return; d.open = false; if (odak) d.firstElementChild.focus(); };
    document.addEventListener('click', e => { if (!d.contains(e.target)) kapat(); });
    addEventListener('keydown', e => { if (e.key === 'Escape') kapat(true); });
    d.addEventListener('focusout', e => { if (e.relatedTarget && !d.contains(e.relatedTarget)) kapat(); });
    d.addEventListener('toggle', () => { if (d.open) d.querySelector(':checked').focus(); });
  });
})();
