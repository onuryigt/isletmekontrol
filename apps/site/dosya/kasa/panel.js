// Panel örneği: Bugün ve Menü. Sayılar örnek veridir.
const SAAT = [['08',1240,1410],['09',2980,2650],['10',3420,3180],['11',3960,4020],['12',7850,6900],['13',9240,8120],['14',6110,5480],['15',3870,3940],['16',4260,3510],['17',2680,2300]];
const CIRO = SAAT.reduce((t, s) => t + s[1], 0), GECEN = SAAT.reduce((t, s) => t + s[2], 0), FIS = 123;
const COK = [['Çay',214],['Türk Kahvesi',61],['Ayran',58],['Izgara Köfte',27],['Mercimek Çorbası',41],['Adana Kebap',19]].map(([ad, n]) => ({u:urunAd(ad), n, t:urunAd(ad).fiyat * n})).sort((a, b) => b.t - a.t);
const gun = new Date().toLocaleDateString('tr-TR', {weekday:'long'}).toLocaleLowerCase('tr');
const KAT_IKON = ['corba','salata','ara','izgara','burger','pizza','kahvalti','tost','tatli','pastane','kahve','buzlu','cay','mesrubat'];
let G = {sayfa: sayfaQ.get('sayfa') === 'menu' ? 'menu' : 'bugun', ara:'', kat:'', duzen:null, haber:null};
const NAV = [['bugun','ev','Bugün'],['satislar','cizgi','Satışlar'],['menu','menu','Menü'],['stok','kutu','Stok'],['gider','cuzdan','Giderler'],['ekip','ekip','Ekip'],['musteri','kisi','Müşteriler'],['ayar','ayar','Ayarlar']];
const grafik = () => { const m = 10000, kol = s => `<div class="kol" tabindex="0" data-ip="${s[0]}.00: ${kisaTl(s[1])}, geçen ${gun} ${kisaTl(s[2])}"><span class="cubuk" style="height:${s[1]/m*100}%"></span><i style="bottom:${s[2]/m*100}%"></i><small>${s[0]}</small></div>`; return `<figure class="grafik" aria-label="Saatlere göre satış"><div class="izgara"><span style="bottom:100%">10 bin</span><span style="bottom:50%">5 bin</span></div><div class="kollar">${SAAT.map(kol).join('')}</div></figure>`; };
function bugun() {
  const fark = Math.round((CIRO / GECEN - 1) * 100), is_ = (yazi, alt, e, v, dug) => `<div class="isSatir"><span>${yazi}<small>${alt}</small></span>${d(e, v, dug, 'yazi')}</div>`;
  return `<header class="pBas"><h1>Bugün</h1><small>${TARIH}</small></header><div class="bugunIzgara">
  <section class="ciro"><div class="ciroUst"><div class="buyukTutar"><span>Satış</span><b>${kisaTl(CIRO)}</b></div><p>Geçen ${gun} bu saatte ${kisaTl(GECEN)}. Bugün %${fark} fazla.</p></div>${grafik()}<div class="aciklama"><span><i class="k1"></i>Bugün</span><span><i class="k2"></i>Geçen ${gun}</span></div></section>
  <section class="durumlar"><div class="oz"><span>Fiş</span><b>${FIS}</b></div><div class="oz"><span>Ortalama hesap</span><b>${tl(Math.round(CIRO / FIS * 100) / 100)}</b></div><div class="oz"><span>Açık hesap</span><b>9 masa, ₺13.447,50</b></div><h2>Bakılacaklar</h2>
    ${is_('2 ürün tükendi','Karides Güveç, Kazandibi','sayfa','menu','Menüyü aç')}${is_('Dün kasada ₺20,00 eksik','Sayan: Selin','yok','Kasa kapanışı','Sayımı aç')}${is_('3 faturanın vadesi geçti','Toplam ₺13.295,00','yok','Faturalar','Faturalar')}</section>
  <section class="cok"><h2>En çok satanlar</h2>${COK.map(x => `<div class="cokSatir"><img src="${x.u.foto}" alt=""><span class="ad">${x.u.ad}</span><span class="say">${x.n} adet</span><b>${kisaTl(x.t)}</b></div>`).join('')}${d('sayfa','menu','Bütün ürünler' + ik('ileri'),'yazi hepsi')}</section></div>`;
}
const sade = s => s.toLocaleLowerCase('tr').replace(/[ıîğüûşöçâ]/g, c => ({'ı':'i','î':'i','ğ':'g','ü':'u','û':'u','ş':'s','ö':'o','ç':'c','â':'a'}[c])).replace(/̇/g, '');
function urunSatirlari() {
  const l = Object.values(URUNLER).filter(u => (G.kat === '' || u.kat === +G.kat) && (!G.ara || sade(u.ad).includes(sade(G.ara)))); let k = -1;
  return l.map(u => (u.kat !== k ? (k = u.kat, `<h2>${MENU[k][0]}</h2>`) : '') + `<div class="pUrun${u.yok ? ' yok' : ''}">${u.foto ? `<img src="${u.foto}" alt="" loading="lazy">` : `<span class="fotoYok">${ik(KAT_IKON[u.kat])}</span>`}<span class="ad">${u.ad}</span>` +
    (G.duzen === u.id ? `<input id="fiyat" inputmode="decimal" aria-label="${u.ad} fiyatı" value="${String(u.fiyat).replace('.', ',')}">` : d('fiyat', u.id, tl(u.fiyat), 'fiyatDug', `aria-label="${u.ad}, ${tl(u.fiyat)}, fiyatı değiştir"`)) +
    d('yokla', u.id, u.yok ? 'Tükendi' : 'Satışta', 'satista', `aria-pressed="${!u.yok}"`) + '</div>').join('') || `<p class="bos">“${kac(G.ara)}” adlı ürün yok.</p>`;
}
const menu = () => `<header class="pBas"><h1>Menü</h1><small>${Object.keys(URUNLER).length} ürün</small></header><div class="araclar"><label class="aramaKutu">${ik('ara_')}<input id="ara2" type="search" placeholder="Ürün ara" aria-label="Ürün ara" value="${kac(G.ara)}"></label><label class="secKutu"><select id="kat2" aria-label="Kategori"><option value="">Bütün kategoriler</option>${MENU.map((m, i) => `<option value="${i}" ${G.kat === String(i) ? 'selected' : ''}>${m[0]}</option>`).join('')}</select>${ik('ok')}</label></div><div id="urunler">${urunSatirlari()}</div>`;
const obur = () => `<header class="pBas"><h1>Diğer</h1></header><div class="pListe">${NAV.slice(4).map(([v, i, ad]) => d('yok', ad, ik(i) + `<span>${ad}</span>`)).join('')}${d('kasa','', ik('geri') + '<span>Kasaya dön</span>')}</div>`;
function haber() { let e = $('#pHaber'); e.innerHTML = G.haber ? `<div class="sonuc-satir${G.haber.geri ? '' : ' yalin'}" role="status"><span>${kac(G.haber.yazi)}</span>${G.haber.geri ? d('geri','', ik('geriAl') + 'Geri al', 'yazi') : ''}</div>` : ''; }
function ciz() {
  const nav = l => l.map(([v, i, ad]) => d(/^(bugun|menu)$/.test(v) ? 'sayfa' : 'yok', /^(bugun|menu)$/.test(v) ? v : ad, ik(i) + `<span>${ad}</span>`, G.sayfa === v ? 'acik' : '', `aria-current="${G.sayfa === v}"`)).join('');
  $('#kok').innerHTML = `<nav class="ray pRay" aria-label="Panel"><img class="marka" src="../logo/roofpos-logo-beyaz.svg" alt="Roof POS">${nav(NAV)}${d('sayfa','diger', ik('diger') + '<span>Diğer</span>', 'yalnizTel' + (G.sayfa === 'diger' ? ' acik' : ''))}${kasayaDon('Kasaya dön')}</nav><div id="govde">${G.sayfa === 'menu' ? menu() : G.sayfa === 'diger' ? obur() : bugun()}</div><div id="pHaber"></div><div id="ip" hidden></div>`; haber();
}
const listeCiz = () => { $('#urunler').innerHTML = urunSatirlari(); if (G.duzen) { const i = $('#fiyat'); i.focus(); i.select(); } };
function fiyatYaz(kaydet) { const u = URUNLER[G.duzen]; if (!u) return; const v = parseFloat($('#fiyat').value.replace(/\./g, '').replace(',', '.')), eski = u.fiyat; G.duzen = null;
  if (kaydet && v > 0 && v !== eski) { u.fiyat = Math.round(v * 100) / 100; G.haber = {yazi:`${u.ad} ${tl(u.fiyat)} oldu`, geri:() => { u.fiyat = eski; }}; haber(); } listeCiz(); }
Object.assign(is, {
  sayfa(v) { G.sayfa = v; G.haber = null; ciz(); $('#govde').scrollTop = 0; }, yok(ad) { G.haber = {yazi:`${ad} bu taslakta çizilmedi`}; haber(); },
  fiyat(id) { if (G.duzen) fiyatYaz(true); G.duzen = id; listeCiz(); }, yokla(id) { const u = URUNLER[id]; u.yok = !u.yok; G.haber = {yazi:u.yok ? `${u.ad} tükendi, kasada kapandı` : `${u.ad} yeniden satışta`, geri:() => { u.yok = !u.yok; }}; haber(); listeCiz(); },
  geri() { G.haber.geri(); G.haber = {yazi:'Geri alındı'}; haber(); listeCiz(); }
});
document.addEventListener('input', e => { if (e.target.id === 'ara2') { G.ara = e.target.value; G.duzen = null; listeCiz(); } if (e.target.id === 'kat2') { G.kat = e.target.value; listeCiz(); $('#govde').scrollTop = 0; } });
document.addEventListener('keydown', e => { if (e.target.id !== 'fiyat') return; if (e.key === 'Enter') fiyatYaz(true); if (e.key === 'Escape') fiyatYaz(false); });
document.addEventListener('focusout', e => { if (e.target.id === 'fiyat' && G.duzen) setTimeout(() => { if (G.duzen && document.activeElement?.id !== 'fiyat') fiyatYaz(true); }, 150); });
const ipGoster = e => { const k = e.target.closest?.('.kol'), t = $('#ip'); if (!t) return; t.hidden = !k; if (k) { const r = k.getBoundingClientRect(); t.textContent = k.dataset.ip; t.style.left = Math.max(8, Math.min(innerWidth - t.offsetWidth - 8, r.x + r.width/2 - t.offsetWidth/2)) + 'px'; t.style.top = r.y - 44 + 'px'; } };
['pointerover', 'focusin'].forEach(x => document.addEventListener(x, ipGoster));
ciz();
