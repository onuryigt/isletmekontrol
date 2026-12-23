// Mutfak ekranı. Kaleme dokun: biter. "Hazır": fişin tamamı biter. Geri al fişin kendi yerinde durur, kartlar kaymaz.
const HEDEF = 15, dkOnce = n => Date.now() - n*6e4;
const F = (masa, garson, dk, l, o={}) => ({masa, garson, saat:dkOnce(dk), l:l.map(([ad, adet=1, secim='', not='', iptal=0]) => ({ad, adet, secim, not, iptal, tamam:false})), not:'', ...o});
let FIS = [
  F('5', 'Mine', 17, [['Künefe', 1], ['Şalgam Suyu', 2]]),
  F('7', 'Emre', 14, [['Karışık Pizza', 1, 'İnce hamur'], ['Klasik Burger', 2, 'İyi, Soğansız'], ['Kola', 3]]),
  F('11', 'Selin', 11, [['Karışık Izgara (2 kişilik)', 3, 'Lavaş ayrı', 'Bir tanesi az pişsin'], ['Yayık Ayran (1 litre)', 1]], {not:'Doğum günü'}),
  F('3', 'Emre', 9, [['Karışık Tost', 2, 'Domatesli'], ['Çay', 2]]),
  F('2', 'Mine', 7, [['Izgara Köfte', 2], ['Tavuk Şiş', 2, 'Acısız'], ['Çoban Salata', 1, 'Sos ayrı', '', 1], ['Ayran', 4]]),
  F('T5', 'Emre', 5, [['Patates Kızartması', 1], ['Ev Yapımı Limonata', 3]]),
  F('T2', 'Emre', 3, [['San Sebastian Cheesecake', 1], ['Buzlu Latte', 2, 'Yulaf']]),
  F('8', 'Mine', 1, [['Türk Kahvesi', 2, 'Orta']])
];
// Bu oturumda kasadan gönderilenler sona eklenir.
(KASA?.mutfak || []).forEach(m => FIS.push({masa:m.masa, garson:m.garson, saat:m.saat, not:m.not, l:m.l.map(x => ({ad:URUNLER[x.u].ad, adet:x.adet, secim:x.secim, not:x.not, iptal:0, tamam:false}))}));
FIS.forEach((f, i) => { f.id = i; f.durum = 'bekler'; });
const BITEN_ORNEK = [F('12', 'Selin', 33, [['Serpme Kahvaltı (2 kişilik)', 2], ['Çay', 8]]), F('5', 'Mine', 74, [['Adana Kebap', 2, 'Soğansız, Lavaş ayrı']])];
BITEN_ORNEK.forEach((f, i) => { f.id = 100 + i; f.durum = 'bitti'; f.l.forEach(l => l.tamam = true); }); FIS.push(...BITEN_ORNEK);
let G = {sekme:'aktif', yer:'hepsi'}, akis = -1e9, bekle = {};
const icecek = l => URUNLER[urunAd(l.ad).id].tur === 'icecek';
const kalemleri = f => f.l.filter(l => G.yer === 'hepsi' || (G.yer === 'bar') === icecek(l));
const gecti = f => (Date.now() - f.saat) / 6e4 >= HEDEF;
const suz = () => FIS.filter(f => kalemleri(f).length).filter(f => G.sekme === 'biten' ? f.durum === 'bitti' : f.durum !== 'bitti' && (G.sekme !== 'geciken' || gecti(f)));
const say = s => { const o = G.sekme; G.sekme = s; const n = suz().filter(f => s === 'biten' || f.durum === 'bekler').length; G.sekme = o; return n; };
function fisCiz(f) {
  const dk = Math.floor((Date.now() - f.saat) / 6e4), gec = gecti(f) && f.durum === 'bekler', l = kalemleri(f), biten = f.durum !== 'bekler';
  return `<article class="fis${gec ? ' gec' : ''}${biten ? ' bitti' : ''}" data-fis="${f.id}"><header><h2>${masaAd(f.masa)}</h2><span class="sure">${biten ? 'Hazır' : dk < 1 ? 'Yeni' : dk + ' dk'}</span><small>${kac(f.garson)}${gec ? ', gecikti' : ''}</small></header>` +
    (f.not ? `<p class="fisNot">${ik('not')}${kac(f.not)}</p>` : '') +
    l.map(x => d('kalem', f.id + '.' + f.l.indexOf(x), `<b>${x.adet}</b><span><span class="ad">${x.ad}</span>${x.secim ? `<span class="secim">${kac(x.secim)}</span>` : ''}${x.not ? `<span class="kalemNot">${kac(x.not)}</span>` : ''}${x.iptal ? '<span class="iptalYazi">İptal edildi</span>' : ''}</span>${x.tamam ? ik('onay') : ''}`, 'mKalem' + (x.tamam ? ' tamam' : '') + (x.iptal ? ' iptal' : ''), `aria-pressed="${x.tamam}" ${biten || x.iptal ? 'disabled' : ''}`)).join('') +
    (biten ? d('geri', f.id, ik('geriAl') + 'Geri al', 'fisAlt geri') : d('hazir', f.id, 'Hazır', 'fisAlt')) + '</article>';
}
function ciz() {
  const l = suz(), sek = (v, ad, n) => d('sekme', v, `${ad} <b>${n}</b>`, G.sekme === v ? 'acik' : '', `aria-pressed="${G.sekme === v}"`), yer = (v, ad) => d('yer', v, ad, G.yer === v ? 'acik' : '', `aria-pressed="${G.yer === v}"`), gec = say('geciken');
  const kay = $('#fisler')?.scrollTop || 0;
  $('#kok').innerHTML = `<header class="tepe">${kasayaDon('Mutfak')}<div class="dilim">${sek('aktif','Hazırlanacak', say('aktif'))}${sek('geciken','Geciken', gec)}${sek('biten','Biten', say('biten'))}</div><div class="dilim yerler" role="group" aria-label="Hazırlama yeri">${yer('hepsi','Hepsi')}${yer('mutfak','Mutfak')}${yer('bar','Bar')}</div>${saat()}</header><div id="fisler"></div>`;
  // Eski fiş solda ve üstte: her fiş en kısa sütuna konur.
  const kutu = $('#fisler'), n = Math.max(1, Math.floor((innerWidth - 32) / 325)); kutu.style.setProperty('--n', n);
  kutu.innerHTML = l.length ? '<div class="sutun"></div>'.repeat(n) : `<p class="bos">${G.sekme === 'geciken' ? 'Geciken sipariş yok.' : G.sekme === 'biten' ? 'Biten sipariş yok.' : 'Bekleyen sipariş yok.'}</p>`;
  const s = [...kutu.querySelectorAll('.sutun')]; l.forEach(f => { const k = s.reduce((a, b) => b.offsetHeight < a.offsetHeight - 2 ? b : a); k.insertAdjacentHTML('beforeend', fisCiz(f)); });
  kutu.scrollTop = kay;
}
const yerinde = f => { const e = document.querySelector(`[data-fis="${f.id}"]`), h = e.offsetHeight; e.outerHTML = fisCiz(f); document.querySelector(`[data-fis="${f.id}"]`).style.minHeight = h + 'px'; sayaclar(); };
const sayaclar = () => ['aktif', 'geciken', 'biten'].forEach(s => { $(`[data-is=sekme][data-v=${s}] b`).textContent = say(s); });
const kilitli = () => performance.now() - akis < 600;
function bitir(f) { f.durum = 'hazir'; yerinde(f); clearTimeout(bekle.t); bekle.t = setTimeout(() => { FIS.forEach(x => { if (x.durum === 'hazir') x.durum = 'bitti'; }); akis = performance.now(); ciz(); }, 6000); f.an = performance.now(); }
Object.assign(is, {
  sekme(v) { FIS.forEach(x => { if (x.durum === 'hazir') x.durum = 'bitti'; }); G.sekme = v; ciz(); $('#fisler').scrollTop = 0; }, yer(v) { G.yer = v; ciz(); },
  kalem(v) { if (kilitli()) return; const [i, j] = v.split('.').map(Number), f = FIS.find(f => f.id === i); f.l[j].tamam = !f.l[j].tamam; if (f.l.every(l => l.tamam || l.iptal)) bitir(f); else yerinde(f); },
  hazir(v) { if (kilitli()) return; const f = FIS.find(f => f.id === +v), k = kalemleri(f); f.once = f.l.map(l => l.tamam); k.forEach(l => l.tamam = true); if (f.l.every(l => l.tamam || l.iptal)) bitir(f); else ciz(); },
  // Çift dokunuş, biten fişi hemen geri açmaz.
  geri(v) { const f = FIS.find(f => f.id === +v); if (performance.now() - (f.an || -1e9) < 700) return; f.durum = 'bekler'; f.l.forEach((l, i) => l.tamam = f.once ? f.once[i] : false); f.once = null; if (G.sekme === 'biten') ciz(); else yerinde(f); }
});
addEventListener('resize', ciz); setInterval(() => { if (!FIS.some(f => f.durum === 'hazir')) ciz(); }, 3e4);
document.fonts.ready.then(ciz); ciz();
