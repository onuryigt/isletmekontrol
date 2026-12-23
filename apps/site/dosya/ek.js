'use strict';
// Geniş ekranda grup adları solda, seçilen grubun içeriği sağda durur. Betik çalışmazsa bölümler yine açılıp kapanır.
(() => {
  const oz = document.querySelector('.oz'); if (!oz) return;
  const l = [...oz.querySelectorAll('details')], genis = matchMedia('(min-width:1000px)');
  // Telefonda gruplar birbirini kapatmaz; yoksa dokunulan başlık ekrandan kaçar.
  const boy = () => { oz.style.minHeight = ''; if (!genis.matches) return; const ic = l.find(d => d.open)?.querySelector('.ic'); oz.style.minHeight = Math.max(ic ? ic.offsetHeight : 0, l.reduce((t, d) => t + d.firstElementChild.offsetHeight + 1, 0)) + 'px'; };
  l.forEach(d => {
    d.firstElementChild.addEventListener('click', e => { if (genis.matches && d.open) e.preventDefault(); });
    d.addEventListener('toggle', () => { if (genis.matches && d.open) l.forEach(o => { if (o !== d) o.open = false; }); boy(); });
  });
  genis.addEventListener('change', () => { if (genis.matches) { const ilk = l.find(d => d.open) || l[0]; l.forEach(d => d.open = d === ilk); } boy(); });
  addEventListener('resize', boy);
  document.fonts.ready.then(boy); boy();
})();
