'use strict';
(() => {
  if (document.querySelector('.moduller')) return ornek(); // fiyat sayfası tutarları kendisi günceller
  ornek();
  function ornek() {
  // Örnek kasa yalnız ziyaretçi isteyince yüklenir. Betik çalışmazsa bağlantı kasayı ayrı sayfada açar.
  const d = document.querySelector('#ornek'), c = d.querySelector('iframe');
  document.querySelectorAll('[data-ornek]').forEach(a => a.addEventListener('click', e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || !d.showModal) return;
    e.preventDefault();
    c.src = a.getAttribute('href') + (matchMedia('(max-width:699px)').matches ? '&ekran=telefon' : '');
    document.documentElement.classList.add('kilit'); d.showModal();
  }));
  d.querySelector('button').addEventListener('click', () => d.close());
  d.addEventListener('close', () => document.documentElement.classList.remove('kilit'));

  }
  // <!--fiyatli-->
  // Sayfadaki fiyatlar sunucu ayarıyla aynıdır (23.12.2026). Yayında güncel yanıt bunların yerine geçer.
  if (/(^|\.)roofpos\.com$/.test(location.hostname)) fetch('/api/billing/plans').then(r => r.ok ? r.json() : Promise.reject()).then(p => {
    const tl = n => '₺' + n.toLocaleString('tr-TR', Number.isInteger(n) ? {} : {minimumFractionDigits:2, maximumFractionDigits:2});
    const mod = k => p.modules.find(m => m.key === k).monthlyPerBranchKurus / 100;
    const f = {tek: p.tiers[0].monthlyPerBranchKurus / 100, sales: mod('SALES'), pos: mod('POS'), stock: mod('STOCK'), finance: mod('FINANCE'), loyalty: mod('LOYALTY'), bonus: mod('BONUS'), pos_hub: mod('POS_HUB'), ai: mod('AI'), api_access: mod('API_ACCESS')}; f.toplam = f.tek + f.sales + f.pos;
    if (Number.isFinite(f.toplam)) document.querySelectorAll('[data-f]').forEach(e => { if (Number.isFinite(f[e.dataset.f])) e.textContent = tl(f[e.dataset.f]); });
  }).catch(() => {});
  // <!--fiyatsiz--><!--/fiyat-->
})();
