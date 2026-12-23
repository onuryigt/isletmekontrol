'use strict';
/* Betiksiz: açılır bölümler <details>, telefondaki menü #menu adresiyle açılır, #ust ile kapanır. Betik klavye ve odak düzenini ekler. */
(() => {
  const nav = document.querySelector('#menu'), ust = document.querySelector('#ust'), ac = document.querySelector('.menu-ac'), kapat = document.querySelector('.menu-kapat');
  const bolum = [...nav.querySelectorAll('details')], genis = matchMedia('(min-width:1160px)'), arka = [...document.querySelectorAll('.atla,main,.alt,.ust .logo,.hesap-bag')].filter(e => !nav.contains(e));
  const acik = () => nav.classList.contains('acik');
  [ac, kapat].forEach(a => a.setAttribute('role', 'button')); ac.setAttribute('aria-expanded', 'false'); ac.setAttribute('aria-controls', 'menu');
  function durum(v, odak = true) {
    nav.classList.toggle('acik', v); document.documentElement.classList.toggle('kilit', v); ac.setAttribute('aria-expanded', v); arka.forEach(e => e.inert = v);
    if (!v) bolum.forEach(d => d.open = false);
    if (odak) (v ? kapat : ac).focus();
  }
  if (location.hash === '#menu') { history.replaceState(null, '', location.pathname + location.search); if (!genis.matches) durum(true); }
  ac.addEventListener('click', e => { e.preventDefault(); durum(true); });
  kapat.addEventListener('click', e => { e.preventDefault(); durum(false); });
  [ac, kapat].forEach(a => a.addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); a.click(); } }));
  bolum.forEach(d => d.addEventListener('toggle', () => { if (d.open) bolum.forEach(o => { if (o !== d) o.open = false; }); }));
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return; const d = bolum.find(x => x.open);
    if (acik()) durum(false); else if (d) { d.open = false; d.firstElementChild.focus(); }
  });
  document.addEventListener('click', e => { if (genis.matches && !e.target.closest('#menu details')) bolum.forEach(d => d.open = false); if (acik() && e.target.closest('#menu a[href]:not(.menu-kapat)')) durum(false, false); });
  nav.addEventListener('focusout', e => { if (genis.matches && e.relatedTarget && !nav.contains(e.relatedTarget)) bolum.forEach(d => d.open = false); });
  genis.addEventListener('change', () => { if (acik()) durum(false, false); bolum.forEach(d => d.open = false); });
  addEventListener('pageshow', e => { if (e.persisted) { if (acik()) durum(false, false); bolum.forEach(d => d.open = false); } });
})();
