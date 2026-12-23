// Gün sonu: 1 açık hesaplar, 2 sayım, 3 kapanış. Beklenen tutar sayım bitmeden gösterilmez.
const PARA = [200,100,50,20,10,5], ACILIS = 2000, NAKIT = 18465, GIDER = 640, KALACAK = 2000;
const OBUR = [['Kart',41280,96],['Yemek kartı',6150,14],['Karekod',3420,9],['Cari',1250,2]];
const acikTutar = a => { let t = a.satirlar.reduce((t, l) => { if (l.iptal || l.ikram) return t; const u = URUNLER[l.u]; let f = u.fiyat; (u.sec||[]).forEach((g, i) => (l.secim[i]||[]).forEach(k => f += g.s[k][1])); return t + f * l.adet * (1 - (l.ind||0)/100); }, 0); return t * (1 - a.indirim/100) - a.odemeler.reduce((t, o) => t + o.tutar, 0); };
let ACIK = sayfaQ.get('acik') === '0' ? [] : KASA ? Object.entries(KASA.adisyon).filter(([, a]) => a.satirlar.length).map(([id, a]) => ({id, garson:a.garson, dk:a.dk, tutar:acikTutar(a)}))
  : [{id:'11', garson:'Selin', dk:91, tutar:5187.5}, {id:'T2', garson:'Emre', dk:18, tutar:475}];
let G = {adim: ACIK.length ? 1 : 2, sec:'200', adet:{}, sayildi:false, kapandi:false};
const deger = k => k === 'bozuk' ? parseFloat((G.adet.bozuk || '0').replace(',', '.')) || 0 : k * (+G.adet[k] || 0);
const toplam = () => [...PARA, 'bozuk'].reduce((t, k) => t + deger(k), 0);
const beklenen = ACILIS + NAKIT - GIDER;
const satir = (a, b, s='') => `<div class="oz${s}"><span>${a}</span><b>${b}</b></div>`;
const tuslar = () => `<div class="tuslar">${['1','2','3','4','5','6','7','8','9',',','0','sil'].map(k => d('tus', k, k === 'sil' ? ik('silTus') : k, '', k === 'sil' ? 'aria-label="Sil"' : k === ',' && G.sec !== 'bozuk' ? 'disabled' : '')).join('')}</div>`;
function sol() {
  if (G.adim === 1) return ACIK.length ? `<h2>${ACIK.length} hesap açık</h2><p>Gün kapanmadan ödemesi alınmalı. Kasayı şimdi sayabilirsiniz.</p><div class="liste1">${ACIK.map(a => d('kasa', a.id, `<span class="ad">${masaAd(a.id)}<small>${kac(a.garson)}${a.dk ? `, ${a.dk} dk` : ''}</small></span><b>${tl(a.tutar)}</b>${ik('ileri')}`, 'acikHesap')).join('')}</div>` : '<h2>Açık hesap yok</h2>';
  if (G.adim === 2) return `<h2>Çekmecedeki parayı sayın</h2><p>Adedi yazın, tutarı kasa hesaplar.</p><div class="kupurler">${[...PARA, 'bozuk'].map(k => d('sec', k, `<span class="kupur">${k === 'bozuk' ? 'Bozuk para' : '₺' + k}</span>${k === 'bozuk' ? '<span class="carpi"></span>' : '<span class="carpi">adet</span>'}<span class="adetKutu">${G.adet[k] || (k === 'bozuk' ? '₺0' : '0')}</span><b>${tl(deger(k))}</b>`, 'kupurSatir' + (G.sec === String(k) ? ' sec' : '') + (deger(k) ? '' : ' bosluk'), `aria-pressed="${G.sec === String(k)}"`)).join('')}</div>`;
  const s = toplam(), f = s - beklenen;
  return `<div class="ikiSutun"><section><h2>Nakit</h2>${satir('Açılış parası', tl(ACILIS))}${satir('Nakit satış', tl(NAKIT))}${satir('Kasadan gider', tl(-GIDER))}${satir('Beklenen', tl(beklenen), ' kalin')}${satir('Sayılan', tl(s), ' kalin')}${satir(f < 0 ? 'Eksik' : f > 0 ? 'Fazla' : 'Fark', f ? tl(Math.abs(f)) : 'Yok', f ? ' fark' : '')}</section>` +
    `<section><h2>Diğer ödemeler</h2>${OBUR.map(o => satir(`${o[0]} <small>${o[2]} işlem</small>`, tl(o[1]))).join('')}${satir('Toplam', tl(OBUR.reduce((t, o) => t + o[1], 0)), ' kalin')}</section></div>`;
}
function sag() {
  const s = toplam();
  if (G.adim === 1) { const t = ACIK.reduce((t, a) => t + a.tutar, 0); return `<div class="buyukTutar"><span>Açık hesaplar</span><b>${tl(t)}</b></div><div class="itici"></div>${d('adim', 2, 'Sayıma geç', 'dolu')}`; }
  if (G.adim === 2) return `<div class="buyukTutar"><span>Sayılan</span><b>${tl(s)}</b></div><div class="itici"></div>${tuslar()}<div class="grup">${d('sonraki','', G.sec === 'bozuk' ? 'Başa dön' : 'Sonraki')}</div>${d('bitir','','Sayımı bitir','dolu', s ? '' : 'disabled')}`;
  if (G.kapandi) return `<div class="buyukTutar"><span>${TARIH}</span><b>Gün kapandı</b></div>${satir('Kasada kalan', tl(KALACAK))}${satir('Teslim edilen', tl(s - KALACAK))}<div class="itici"></div>${d('kasa','','Kasaya dön','dolu')}`;
  const neden = ACIK.length ? `<p class="neden">${ACIK.length} hesap açık. Önce ödemelerini alın.</p>` : '';
  return `<div class="buyukTutar"><span>Günün satışı</span><b>${tl(NAKIT + OBUR.reduce((t, o) => t + o[1], 0))}</b></div>${satir('Yarına kalacak', tl(KALACAK))}${satir('Teslim edilecek', tl(s - KALACAK))}<div class="itici"></div>${neden}<div class="grup">${d('adim', 2, 'Yeniden say')}</div>${ACIK.length ? d('adim', 1, 'Açık hesapları göster', 'dolu') : d('kapat','','Günü kapat','dolu')}`;
}
function ciz() {
  const a = (n, ad) => d('adim', n, ad, G.adim === n ? 'acik' : '', `aria-pressed="${G.adim === n}" ${n === 3 && !G.sayildi || G.kapandi ? 'disabled' : ''}`);
  const kay = G.adim === 2 && $('.kupurler') ? $('.gsSol').scrollTop : 0;
  $('#kok').innerHTML = `<header class="tepe">${kasayaDon('Gün sonu')}<div class="dilim">${ACIK.length ? a(1, `Açık hesaplar <b>${ACIK.length}</b>`) : ''}${a(2, 'Sayım')}${a(3, 'Kapanış')}</div><span class="tarih">${TARIH}</span></header><div class="gsGovde"><div class="gsSol">${sol()}</div><aside class="gsSag">${sag()}</aside></div>`;
  $('.gsSol').scrollTop = kay; $('.kupurSatir.sec')?.scrollIntoView({block:'nearest'});
}
let son = -1e9;
Object.assign(is, {
  adim(n) { if (performance.now() - son < 500) return; G.adim = +n; son = performance.now(); ciz(); }, sec(k) { G.sec = String(k); G.yeni = true; ciz(); },
  tus(t) { const k = G.sec; let v = G.yeni && t !== 'sil' ? '' : G.adet[k] || ''; G.yeni = false; if (t === 'sil') v = v.slice(0, -1); else if (t === ',') { if (v && !v.includes(',')) v += ','; } else if (v.length < (k === 'bozuk' ? 7 : 4) && !/,\d\d$/.test(v)) v = (v === '0' ? '' : v) + t; G.adet[k] = v; ciz(); },
  sonraki() { const l = [...PARA.map(String), 'bozuk']; G.sec = l[(l.indexOf(G.sec) + 1) % l.length]; G.yeni = true; ciz(); },
  bitir() { G.sayildi = true; G.adim = 3; son = performance.now(); ciz(); }, kapat() { if (performance.now() - son < 700) return; G.kapandi = true; ciz(); }
});
document.addEventListener('keydown', e => { if (G.adim !== 2 || e.ctrlKey || e.metaKey) return; if (/^[\d,]$/.test(e.key)) is.tus(e.key); else if (e.key === 'Backspace') is.tus('sil'); else if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); is.sonraki(); } });
ciz();
