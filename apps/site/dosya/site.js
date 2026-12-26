'use strict';
(() => {
  if (document.querySelector('.moduller')) return; // fiyat sayfası tutarları kendisi günceller
  // Sayfadaki fiyatlar sunucu ayarıyla aynıdır (23.12.2026). Yayında güncel yanıt bunların yerine geçer.
  if (/(^|\.)roofpos\.com$/.test(location.hostname)) fetch('/api/billing/plans').then(r => r.ok ? r.json() : Promise.reject()).then(p => {
    const tl = n => '₺' + n.toLocaleString('tr-TR', Number.isInteger(n) ? {} : {minimumFractionDigits:2, maximumFractionDigits:2});
    const mod = k => p.modules.find(m => m.key === k).monthlyPerBranchKurus / 100;
    const f = {tek: p.tiers[0].monthlyPerBranchKurus / 100, sales: mod('SALES'), pos: mod('POS'), stock: mod('STOCK'), finance: mod('FINANCE'), loyalty: mod('LOYALTY'), bonus: mod('BONUS'), pos_hub: mod('POS_HUB'), ai: mod('AI'), api_access: mod('API_ACCESS')}; f.toplam = f.tek + f.sales + f.pos;
    if (Number.isFinite(f.toplam)) document.querySelectorAll('[data-f]').forEach(e => { if (Number.isFinite(f[e.dataset.f])) e.textContent = tl(f[e.dataset.f]); });
  }).catch(() => {});
})();
