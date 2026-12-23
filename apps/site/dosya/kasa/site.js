'use strict';
/* Örnek ekranlarla tanıtım sayfası arasındaki tek bağ: kasada gönderilen sipariş mutfak ekranına düşer.
   Veri yalnız bu sekmede kalır, hiçbir yere gönderilmez. */
(() => {
  if (parent === window) return;
  const soru = new URLSearchParams(location.search), ad = soru.get('ad') || 'kasa';
  const uyu = v => document.body.classList.toggle('uyku', v);
  const de = m => parent.postMessage({kasa: ad, ...m}, '*');
  uyu(true);
  addEventListener('pointerdown', () => uyu(false), true);
  addEventListener('keydown', () => uyu(false), true);
  document.documentElement.addEventListener('mouseleave', () => uyu(true));
  const dinle = f => addEventListener('message', e => { if (e.source !== parent || !e.data) return; if (e.data.uyu) uyu(true); f(e.data); });

  if (document.body.classList.contains('mutfak')) {
    if (ad === 'mutfak') document.body.classList.add('tek');
    dinle(m => {
      if (m.git) location.href = 'index.html?ad=kasa&ilk=' + m.git;
      if (!m.fis) return;
      const f = m.fis; FIS.push({id: Math.max(...FIS.map(x => x.id)) + 1, durum:'bekler', masa:f.masa, garson:f.garson, saat:f.saat, not:f.not, l:f.l.map(x => ({ad:URUNLER[x.u].ad, adet:x.adet, secim:x.secim, not:x.not, iptal:0, tamam:false}))});
      G.sekme = 'aktif'; G.yer = 'hepsi'; ciz();
      const e = document.querySelector(`[data-fis="${FIS.at(-1).id}"]`), k = $('#fisler'); e.classList.add('geldi'); k.scrollTop = Math.max(0, e.offsetTop + e.offsetHeight - k.offsetTop - k.clientHeight + 16);
      setTimeout(() => e.classList.remove('geldi'), 4000);
    });
    return;
  }
  if (document.body.classList.contains('gunsonu')) {
    if (ad === 'gunsonu') {
      document.body.classList.add('tek');
      const doldur = () => { G = {adim:2, sec:'200', yeni:true, adet:{200:'62', 100:'48', 50:'31', 20:'34', 10:'22', 5:'19', bozuk:'60'}, sayildi:false, kapandi:false}; ciz(); };
      is.kasa = doldur; doldur();
    }
    dinle(m => { if (m.git) location.href = 'index.html?ad=kasa&ilk=' + m.git; });
    return;
  }
  if (document.body.classList.contains('panelde')) { dinle(m => { if (m.git) location.href = 'index.html?ad=kasa&ilk=' + m.git; }); return; }

  const kur = (id, kisi, liste) => { S.adisyon[id] = yeniAdisyon({kisi, satirlar: liste.map(([ad, n, secim]) => satir(ad, n, secim || {}))}); };
  const git = {
    masalar() { masalaraDon(); },
    satis() { if (!S.adisyon['4']?.satirlar.length) kur('4', 0, [['Mercimek Çorbası',1],['Adana Kebap',1,{0:[0]}],['Ayran',2],['Künefe',1]]); ac('4'); if (!TEL) UI.sec = yeniler(A()).at(-1)?.id ?? null; },
    odeme() { if (UI.ekran === 'odeme') return; git.satis(); odemeAc(); },
    garson() { kur('6', 3, [['Izgara Köfte',1,{0:[2]}],['Tavuk Şiş',2],['Ayran',3]]); ac('6'); }
  };
  if (ad === 'garson') S.adisyon['8'].garson = 'Mine';
  const _gonder = gonder;
  gonder = function (a) {
    const n = yeniler(a).length, masa = masaAd(UI.masa), elle = UI.ekran !== 'odeme', oldu = _gonder(a);
    if (oldu && n) de({olay:'siparis', masa, elle, fis: JSON.parse(JSON.stringify(S.mutfak.at(-1)))});
    return oldu;
  };
  const _ode = ode;
  ode = function (...x) { const a = A(), n = a.odemeler.length; _ode(...x); if (a.odemeler.length > n) de({olay:'odendi'}); };
  let son = ''; const _ciz = ciz;
  ciz = function () { _ciz(); if (UI.ekran !== son) { son = UI.ekran; de({olay:'ekran', ekran: son}); } };
  dinle(m => { if (git[m.git]) { git[m.git](); ciz(); } });
  const ilk = soru.get('ilk'); if (git[ilk]) git[ilk](); ciz();
})();
