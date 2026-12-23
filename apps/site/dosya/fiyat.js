'use strict';
/* Varsayılan fiyatlar sunucudaki ayarla aynı (23.12.2026).
   roofpos.com üstünde sayfa açılınca GET /api/billing/plans yanıtı bunların yerine geçer. */
const FIYAT = {tek:990, cok:790, cokSinir:9, fazla:590, kdv:20, bedavaAy:2, enCok:500,
  modul:{SALES:290, POS:490, STOCK:360, FINANCE:340, LOYALTY:290, BONUS:190, POS_HUB:390, AI:240, API_ACCESS:190}, gerekir:{POS:'SALES', POS_HUB:'SALES'}};
(() => {
  const s = q => document.querySelector(q), hepsi = q => [...document.querySelectorAll(q)];
  const tl = n => '₺' + n.toLocaleString('tr-TR', Number.isInteger(n) ? {} : {minimumFractionDigits:2, maximumFractionDigits:2});
  const kutu = k => s(`[data-mod=${k}]`), ad = k => kutu(k).closest('label').querySelector('b').textContent, g = s('#sube'); let not = '';
  const temel = n => n === 1 ? FIYAT.tek : n <= FIYAT.cokSinir ? n * FIYAT.cok : FIYAT.cokSinir * FIYAT.cok + (n - FIYAT.cokSinir) * FIYAT.fazla;
  function ciz() {
    const n = Math.min(FIYAT.enCok, Math.max(1, Math.floor(+g.value) || 1)), donem = s('[name=donem]:checked').value, yil = donem === 'yillik', ay = yil ? 12 - FIYAT.bedavaAy : 1;
    const l = [['Temel paket', temel(n)], ...hepsi('[data-mod]').filter(b => b.checked).map(b => [ad(b.dataset.mod), FIYAT.modul[b.dataset.mod] * n])];
    const aylik = l.reduce((t, x) => t + x[1], 0), net = aylik * ay;
    s('#kalem').replaceChildren(...l.map(x => { const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span'); a.textContent = x[0]; b.textContent = tl(x[1] * ay); li.append(a, b); return li; }));
    s('#top-ad').textContent = yil ? 'Yıllık' : 'Aylık'; s('#top').textContent = tl(net);
    s('#top-alt').textContent = (not ? not + ' ' : '') + `KDV ile ${tl(net * (100 + FIYAT.kdv) / 100)}.` + (yil ? ` Aylık ödemeye göre ${tl(aylik * FIYAT.bedavaAy)} + KDV daha az.` : n > 1 ? ` Şube başına ortalama ${tl(Math.round(aylik / n * 100) / 100)}.` : ' Kurulum ücreti yok.');
    s('#serit-t').textContent = `${yil ? 'Yıllık' : 'Aylık'} ${tl(net)} + KDV`;
    hepsi('[data-sube]').forEach(b => b.disabled = +b.dataset.sube < 0 ? n <= 1 : n >= FIYAT.enCok);
    const k = s('[data-kayit]'); if (k.protocol === 'https:') k.search = `?sube=${n}&donem=${donem}`; // kayıt kapalıysa düğme e-posta adresidir
    return n;
  }
  hepsi('[data-mod]').forEach(b => b.addEventListener('change', () => {
    const k = b.dataset.mod, ger = FIYAT.gerekir; not = '';
    if (b.checked && ger[k] && !kutu(ger[k]).checked) { kutu(ger[k]).checked = true; not = `${ad(ger[k])} da açıldı, ${ad(k)} için gerekir.`; }
    if (!b.checked) { const l = Object.keys(ger).filter(x => ger[x] === k && kutu(x).checked); l.forEach(x => kutu(x).checked = false); if (l.length) not = `${l.map(ad).join(' ve ')} da kapandı, ${ad(k)} olmadan çalışmaz.`; }
    ciz();
  }));
  hepsi('[data-sube]').forEach(b => b.addEventListener('click', () => { not = ''; g.value = ciz() + +b.dataset.sube; ciz(); }));
  hepsi('[name=donem]').forEach(b => b.addEventListener('change', () => { not = ''; ciz(); }));
  g.addEventListener('input', () => { not = ''; ciz(); }); g.addEventListener('change', () => g.value = ciz());
  s('.moduller').addEventListener('submit', e => e.preventDefault());
  ciz();

  // Telefonda toplam aşağıda kalır: modüller ekrandayken altta tutarı gösterir
  const gor = {}, io = new IntersectionObserver(l => { l.forEach(x => gor[x.target.className] = x.isIntersecting); s('#serit').hidden = !gor.moduller || gor.ozet; }, {rootMargin:'0px 0px -64px'});
  io.observe(s('.moduller')); io.observe(s('.ozet'));

  if (/(^|\.)roofpos\.com$/.test(location.hostname)) fetch('/api/billing/plans').then(r => r.ok ? r.json() : Promise.reject()).then(p => {
    const kd = t => t.monthlyPerBranchKurus / 100, [bir, ...ob] = p.tiers, son = ob.at(-1) || bir, orta = ob.length > 1 ? ob[0] : bir;
    Object.assign(FIYAT, {tek:kd(bir), cok:kd(orta), cokSinir:orta.toBranch, fazla:kd(son), kdv:p.vatPercent, bedavaAy:p.yearlyFreeMonths, enCok:p.maxBranches});
    p.modules.forEach(m => { FIYAT.modul[m.key] = kd(m); const b = kutu(m.key); if (b) { b.closest('label').querySelector('.tut').textContent = tl(kd(m)); if (!m.open) { b.checked = false; b.closest('label').hidden = true; } } });
    hepsi('[data-f]').forEach(e => e.textContent = tl(FIYAT[e.dataset.f])); s('[data-bedava]').textContent = FIYAT.bedavaAy; g.max = FIYAT.enCok;
    s('[data-aralik]').textContent = `2 ile ${FIYAT.cokSinir} şube arası`; s('[data-sonrasi]').textContent = `${FIYAT.cokSinir + 1}. şubeden itibaren`;
    ciz();
  }).catch(() => {});
})();
