'use strict';
const $ = s => document.querySelector(s);
const q = new URLSearchParams(location.search);
const dar = matchMedia('(max-width:699px)'), telMi = () => q.get('ekran') === 'telefon' || dar.matches;
let TEL = telMi(); document.body.classList.toggle('telefon', TEL);
if (q.get('tema') === 'koyu') document.documentElement.dataset.tema = 'koyu';
const ben = 'Mine';
const kac = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const yuvar = n => Math.round(n * 100) / 100;
const tl = n => '₺' + n.toLocaleString('tr-TR', {minimumFractionDigits:2, maximumFractionDigits:2});
const kisaTl = n => Number.isInteger(n) ? '₺' + n.toLocaleString('tr-TR') : tl(n);
const saat = (geri=0) => new Date(Date.now() - geri*6e4).toLocaleTimeString('tr-TR', {hour:'2-digit', minute:'2-digit'});

/* ---------- veri ---------- */
const MASALAR = [...Array(14)].map((_, i) => ({id:String(i+1), ad:'Masa '+(i+1), no:String(i+1), bolum:'Salon'}))
  .concat([...Array(6)].map((_, i) => ({id:'T'+(i+1), ad:'Teras '+(i+1), no:'T'+(i+1), bolum:'Teras'})));
const masaAd = id => id === 'hizli' ? 'Hızlı satış' : MASALAR.find(m => m.id === id).ad;
let sayac = 0;
const satir = (ad, adet=1, secim={}, tur=null) => { const u = urunAd(ad); return {id:'s'+(++sayac), u:u.id, adet, secim, not:'', tur, ikram:false, iptal:null, ind:0}; };
const yeniAdisyon = (o={}) => ({satirlar:[], turlar:[], kisi:0, not:'', dk:0, garson:ben, istendi:false, indirim:0, sebep:'', odemeler:[], odendi:{}, ...o});
const ornek = (dk, kisi, garson, l, o={}) => yeniAdisyon({dk, kisi, garson, turlar:[saat(dk)], satirlar:l.map(([a,n]) => satir(a, n, {}, 0)), ...o});
let sonBitis = -1e9;
let S = {adisyon:{
  '2': ornek(48, 4, 'Mine', [['Izgara Köfte',2],['Tavuk Şiş',2],['Ayran',4],['Çoban Salata',1]]),
  '3': ornek(12, 2, 'Emre', [['Çay',2],['Karışık Tost',2]]),
  '5': ornek(74, 2, 'Mine', [['Adana Kebap',2],['Şalgam Suyu',2],['Künefe',1]], {istendi:true}),
  '7': ornek(26, 3, 'Emre', [['Karışık Pizza',1],['Klasik Burger',2],['Kola',3]]),
  '8': ornek(5, 2, 'Mine', [['Türk Kahvesi',2]]),
  '11': ornek(91, 6, 'Selin', [['Karışık Izgara (2 kişilik)',3],['Yayık Ayran (1 litre)',1],['Fıstıklı Baklava (4 dilim)',2],['Çay',6]]),
  '12': ornek(33, 4, 'Selin', [['Serpme Kahvaltı (2 kişilik)',2],['Çay',8]]),
  'T2': ornek(18, 2, 'Emre', [['Buzlu Latte',2],['San Sebastian Cheesecake',1]]),
  'T5': ornek(41, 3, 'Emre', [['Ev Yapımı Limonata',3],['Patates Kızartması',1]], {cagri:'Garson çağırdı'})
}, sonuc:null, bekleyen:[], mutfak:[]};
// Türk kahvesinde şeker seçimi zorunlu: örnek satırda dolu olsun
S.adisyon['8'].satirlar[0].secim = {0:[2]};
S.adisyon['5'].satirlar[0].secim = {0:[1,2]};

// Mutfak, gün sonu ve panel sayfasından dönünce açık hesaplar yerinde durur.
try { const j = sessionStorage.getItem('roof'); if (j) { sessionStorage.removeItem('roof'); const o = JSON.parse(j); S = o.S; sayac = o.sayac; } } catch {}
const sayfayaGit = ad => { try { sessionStorage.setItem('roof', JSON.stringify({S, sayac})); } catch {} location.href = ad; };
const SAYFA = {'Mutfak ekranı':'mutfak.html', 'Kasa sayımı':'gun-sonu.html', 'Gün sonu (Z)':'gun-sonu.html', 'Panele dön':'panel.html'};

let UI = {ekran:'masalar', masa:null, sec:null, panel:null, tasi:null, haber:null, oran:1, nAcik:false, tus:null, bahsis:0, kalem:{}, iptalAdet:1, adisyonda:false, donus:null, eklendi:false, dokum:false};
// Her "Geri al" kendi kopyasını taşır; yalnız o masaları geri getirir, başka masadaki işe dokunmaz.
const sakla = (...m) => Object.fromEntries((m.length ? m : [UI.masa]).map(id => [id, S.adisyon[id] ? JSON.stringify(S.adisyon[id]) : null]));
const A = () => S.adisyon[UI.masa];
const bosMu = a => !a || (!a.satirlar.length && !a.kisi && !a.not);

/* ---------- hesap ---------- */
const birim = l => { const u = URUNLER[l.u]; let f = u.fiyat; (u.sec||[]).forEach((g, i) => (l.secim[i]||[]).forEach(k => f += g.s[k][1])); return f; };
const tane = l => birim(l) * (1 - (l.ind||0)/100);
const tutar = l => l.iptal || l.ikram ? 0 : yuvar(tane(l) * l.adet);
const araToplam = a => yuvar(a.satirlar.reduce((t, l) => t + tutar(l), 0));
const toplam = a => yuvar(araToplam(a) * (1 - a.indirim/100));
const odenen = a => yuvar(a.odemeler.reduce((t, o) => t + o.tutar, 0));
const kalan = a => yuvar(toplam(a) - odenen(a));
const hesapDurum = a => !a.istendi ? '' : toplam(a) === a.basilan ? 'Hesap istedi' : 'Hesap değişti';
const odenmis = (a, l) => Object.keys(a.odendi).filter(k => k.startsWith(l.id + '-')).length;
const yeniler = a => a.satirlar.filter(l => l.tur === null);
const secimYazi = l => (URUNLER[l.u].sec||[]).flatMap((g, i) => (l.secim[i]||[]).filter(k => !(g.tek && !g.zorunlu && k === 0)).map(k => g.s[k][0])).join(', ');
const eksik = l => { const s = URUNLER[l.u].sec||[]; const i = s.findIndex((g, i) => g.zorunlu && !(l.secim[i]||[]).length); return i < 0 ? null : s[i].ad; };
const ayni = (a, b) => a.u === b.u && a.not === b.not && a.ikram === b.ikram && a.ind === b.ind && a.tur === b.tur && !a.iptal && !b.iptal && JSON.stringify(a.secim) === JSON.stringify(b.secim);
// Seçimi kalkan satır, aynısı varsa onunla birleşir. Böylece "3 Latte" tek satır olur.
function topla(a) {
  if (!a) return;
  for (let i = 0; i < a.satirlar.length; i++) for (let j = a.satirlar.length - 1; j > i; j--) {
    const x = a.satirlar[i], y = a.satirlar[j];
    if (x.id !== UI.sec && y.id !== UI.sec && x.tur === null && !eksik(x) && ayni(x, y)) { x.adet += y.adet; a.satirlar.splice(j, 1); }
  }
}
// Verilebilecek yuvarlak tutarlar; hesabı karşılamayan tutar hiç gösterilmez.
function banknot(t) {
  const s = new Set();
  (t < 50 ? [50,100,200,500] : t <= 500 ? [100,200,500,1000] : [100,500,1000]).forEach(k => { const v = Math.ceil((t + .001)/k)*k; if (v <= 500 || k !== 200) s.add(v); });
  return [...s].sort((a, b) => a - b).slice(0, 3);
}
if (S.adisyon['5']?.istendi) S.adisyon['5'].basilan ??= toplam(S.adisyon['5']);

/* ---------- eylemler ---------- */
function urunEkle(uid, n=1) {
  if (!UI.masa) return;
  const a = S.adisyon[UI.masa] ||= yeniAdisyon();
  Object.assign(UI, {panel:null, haber:null, tus:null, notAcik:false, eklendi:true});
  const u = URUNLER[uid], son = a.satirlar.find(l => l.u === uid && l.tur === null && !l.iptal && !l.not && !l.ikram && !l.ind);
  if (son && !u.sec) { son.adet += n; UI.sec = son.id; }
  else {
    const l = satir(u.ad, n); (u.sec||[]).forEach((g, i) => { if (g.tek && !g.zorunlu) l.secim[i] = [0]; });
    a.satirlar.push(l); UI.sec = l.id;
  }
  topla(a);
}
function gonder(a) {
  const e = yeniler(a).find(eksik);
  if (e) { UI.sec = e.id; UI.haber = {yazi:`${URUNLER[e.u].ad}: ${eksik(e).toLocaleLowerCase('tr')} seçin`}; if (TEL) UI.adisyonda = false; return false; }
  UI.sec = null; topla(a);
  const t = a.turlar.push(saat()) - 1; S.mutfak.push({masa:UI.masa, saat:Date.now(), garson:a.garson, not:a.not, l:yeniler(a).map(l => ({u:l.u, adet:l.adet, secim:secimYazi(l), not:l.not}))}); yeniler(a).forEach(l => l.tur = t);
  return true;
}
function masalaraDon() {
  if (UI.masa) { UI.sec = null; topla(A()); if (bosMu(A())) delete S.adisyon[UI.masa]; }
  Object.assign(UI, {ekran:'masalar', masa:null, sec:null, panel:null, haber:null, tus:null, adisyonda:false, tasi:null, dokum:false}); aramaTemizle();
}
function ac(id) {
  // Ödeme sonucu (para üstü ve Geri al) masa açılınca silinmez; bir sonraki ödemeye ya da gönderime kadar kalır.
  if (S.sonuc && !S.sonuc.yol) S.sonuc = null;
  const a = S.adisyon[id] ||= yeniAdisyon(); a.cagri = '';
  Object.assign(UI, {ekran:'satis', masa:id, sec:null, panel:null, haber:null, tus:null, adisyonda:false, dokum:false});
  menuKonum(-1);
}
function odemeAc() { UI.sec = null; topla(A()); Object.assign(UI, {ekran:'odeme', panel:null, haber:null, kalem:{}, oran:1, nAcik:false, tus:null, bahsis:0, odemelerAcik:false}); }
// "2 Çay" iki ayrı kalemdir; ekranda aynı ürünler tek satırda toplanır.
const kalemler = a => a.satirlar.filter(l => !l.iptal && !l.ikram).flatMap(l => [...Array(l.adet)].map((_, i) => ({k:l.id+'-'+i, l})));
function kalemGrup(a) {
  const m = new Map();
  kalemler(a).forEach(x => { const o = !!a.odendi[x.k], an = [x.l.u, JSON.stringify(x.l.secim), x.l.not, x.l.ind, o].join('|'); if (!m.has(an)) m.set(an, {l:x.l, o, k:[]}); m.get(an).k.push(x.k); });
  return [...m.values()].sort((a, b) => a.o - b.o);
}
const girilen = () => UI.tus?.hedef === 'tutar' ? parseFloat(UI.tus.v.replace(',', '.')) || 0 : 0;
// t: hesaptan düşecek, b: bahşiş, al: alınacak, verilen: elle yazılan ve alınacaktan büyük olan nakit
function hesap() {
  const a = A(), kal = kalan(a); if (UI.ekran !== 'odeme') return {t:kal, b:0, al:kal, tam:true};
  const sec = kalemler(a).filter(x => UI.kalem[x.k]); let t = kal, tam = true;
  if (sec.length) t = sec.reduce((s, x) => s + tane(x.l), 0) * (1 - a.indirim/100);
  else if (UI.oran > 1) t = toplam(a) / UI.oran;
  t = yuvar(Math.min(t, kal)); if (kal - t < .05) t = kal;
  const g = girilen(), bah = x => yuvar(x * UI.bahsis/100); let verilen = null;
  if (g > yuvar(t + bah(t))) verilen = g; else if (g > 0 && g < t) { t = yuvar(g); tam = false; }
  return {t, b:bah(t), al:yuvar(t + bah(t)), verilen, tam};
}
// Geç gelen ikinci dokunuş kalanı da çekmesin: aynı yöntem 3 sn, ötekiler 0,8 sn kapalı kalır.
// Kasiyer ürün, pay ya da tutar seçerse kilit hemen açılır (isle). Gerçek kasada ayrıca her ödemeyle tek kullanımlık anahtar ve beklenen kalan tutar gider.
let sonOdeme = {t:-1e9, yol:null}, kilitSaat;
const AYNI_YOL = 3000, BASKA_YOL = 800;
const kilitli = y => performance.now() - sonOdeme.t < (y === sonOdeme.yol ? AYNI_YOL : BASKA_YOL);
const alindi = y => y === sonOdeme.yol && kilitli(y);
function ode(yol, verilen) {
  if (kilitli(yol)) return;
  const a = A(), h = hesap(); if (h.t <= 0) return;
  if (yeniler(a).length && !gonder(a)) { UI.ekran = 'satis'; return; }
  const geri = sakla(); sonOdeme = {t:performance.now(), yol}; clearTimeout(kilitSaat); kilitSaat = setTimeout(() => { if (UI.ekran === 'odeme') ciz(); }, AYNI_YOL + 20);
  if (yol === 'Nakit') verilen ??= h.verilen ?? undefined;
  const k = h.tam ? Object.keys(UI.kalem) : [];
  a.odemeler.push({yol, tutar:h.t, bahsis:h.b, kalem:k}); k.forEach(k => a.odendi[k] = 1);
  const son = {masa:masaAd(UI.masa), yol, alinan:h.al, verilen: verilen ?? h.al, ustu: yuvar((verilen ?? h.al) - h.al), hizli: UI.masa === 'hizli', geri, ac:UI.masa};
  Object.assign(UI, {kalem:{}, tus:null, nAcik:false, bahsis:0});
  if (kalan(a) > 0) { UI.haber = {yazi: `${yol} ${tl(h.al)} alındı` + (son.ustu ? `, para üstü ${tl(son.ustu)}` : ''), geri}; return; }
  const id = UI.masa; delete S.adisyon[id]; UI.sec = null; S.sonuc = son;
  if (id === 'hizli') { S.adisyon.hizli = yeniAdisyon(); Object.assign(UI, {ekran:'satis', masa:'hizli', panel:null, haber:null, adisyonda:false, dokum:false}); menuKonum(-1); }
  else { UI.masa = null; masalaraDon(); }
}
function geriAl(v) {
  const haberden = v !== 's' && UI.haber?.geri, k = haberden ? UI.haber : S.sonuc; if (!k?.geri) return;
  if (!haberden && k.yol) {
    const simdi = S.adisyon[k.ac];
    if (k.ac === 'hizli' && simdi?.satirlar.length) bekletYap();
    else if (simdi?.satirlar.length) { const y = `${k.masa} yeniden açılmış, önce onu taşıyın`; if (UI.ekran === 'masalar') S.sonuc.uyari = y; else UI.haber = {yazi:y}; return; }
  }
  for (const [id, j] of Object.entries(k.geri)) if (j) S.adisyon[id] = JSON.parse(j); else delete S.adisyon[id];
  if (haberden) { UI.haber = {yazi:'Geri alındı'}; UI.sec = null; return; }
  S.sonuc = null;
  if (k.yol) { if (UI.masa && UI.masa !== k.ac) masalaraDon(); ac(k.ac); UI.haber = {yazi:'Ödeme geri alındı'}; } else S.sonuc = {bilgi:'Geri alındı'};
}
function bekletYap() { UI.sec = null; topla(A() || S.adisyon.hizli); S.bekleyen.push({saat:saat(), a:JSON.stringify(S.adisyon.hizli)}); S.adisyon.hizli = yeniAdisyon(); }
function tekrarla(icecek) {
  const a = A(), son = Math.max(...a.satirlar.filter(l => l.tur !== null && !l.iptal).map(l => l.tur)), yok = [];
  UI.sec = null; UI.haber = null; UI.eklendi = true;
  a.satirlar.filter(l => l.tur === son && !l.iptal && (!icecek || URUNLER[l.u].tur === 'icecek')).forEach(l => {
    if (URUNLER[l.u].yok) return yok.push(URUNLER[l.u].ad);
    a.satirlar.push({...l, id:'s'+(++sayac), secim:JSON.parse(JSON.stringify(l.secim)), tur:null, ikram:false, ind:0}); });
  topla(a); if (yok.length) UI.haber = {yazi:`${yok.join(', ')} tükendi, eklenmedi`};
}
// Birleşen masaların indirimi farklıysa her indirim kendi ürünlerinde kalır.
function indirimiSatiraYaz(a) { a.satirlar.forEach(l => l.ind = yuvar(100 - (100 - (l.ind||0)) * (100 - a.indirim) / 100)); a.indirim = 0; }

const eylem = {
  masa(id) {
    if (!UI.tasi) return ac(id);
    const k = UI.tasi; if (id === k) return; const geri = sakla(k, id), hedef = bosMu(S.adisyon[id]) ? null : S.adisyon[id], kay = S.adisyon[k]; let ek = '';
    if (hedef) { const n = hedef.turlar.length, not = !!kay.not, ind = hedef.indirim !== kay.indirim;
      if (ind) { indirimiSatiraYaz(hedef); indirimiSatiraYaz(kay); }
      hedef.turlar.push(...kay.turlar); hedef.satirlar.push(...kay.satirlar.map(l => ({...l, tur: l.tur === null ? null : l.tur + n}))); hedef.kisi += kay.kisi; hedef.odemeler.push(...kay.odemeler); Object.assign(hedef.odendi, kay.odendi);
      hedef.not = [hedef.not, kay.not].filter(Boolean).join(', '); hedef.basilan ??= kay.basilan; hedef.istendi ||= kay.istendi; hedef.sebep ||= kay.sebep;
      ek = [not && 'not', ind && 'indirim'].filter(Boolean).join(' ve '); if (ek) ek = `, ${ek} taşındı`; }
    else S.adisyon[id] = kay;
    delete S.adisyon[k]; UI.tasi = null; UI.masa = null; UI.ekran = 'masalar';
    S.sonuc = {bilgi: (hedef ? `${masaAd(k)} ve ${masaAd(id)} birleşti. Hesap ${masaAd(id)} üzerinde` : `${masaAd(k)} taşındı, yeni yeri ${masaAd(id)}`) + ek, geri};
  },
  adisyonuAc(id) { ac(id); }, hizli() { ac('hizli'); }, geriMasalar() { masalaraDon(); }, geriAl(v) { geriAl(v); },
  kategori(k) { if (TEL) { UI.sec = null; UI.haber = null; topla(A()); } aramaTemizle(); menuKonum(+k); }, urun(id) { urunEkle(id, carpan($('#arama').value).n); if ($('#arama').value) aramaTemizle(); },
  satir(id) { UI.dokum = false; UI.panel = null; UI.tus = null; UI.haber = null; UI.iptalAdet = 1; UI.sec = UI.sec === id ? null : id; UI.notAcik = false; topla(A()); },
  secenek(v) { const [g, k] = v.split('.').map(Number), l = A().satirlar.find(l => l.id === UI.sec), gr = URUNLER[l.u].sec[g]; const s = l.secim[g] || [];
    l.secim[g] = gr.tek ? [k] : s.includes(k) ? s.filter(x => x !== k) : [...s, k].sort(); if (!l.secim[g].length) delete l.secim[g]; UI.haber = null; },
  arti() { UI.tus = null; A().satirlar.find(l => l.id === UI.sec).adet++; }, adetGir() { UI.tus = UI.tus ? null : {hedef:'adet', v:''}; }, eksi() { UI.tus = null; const l = A().satirlar.find(l => l.id === UI.sec); if (l.adet > 1) l.adet--; },
  sil() { const geri = sakla(), a = A(), l = a.satirlar.find(l => l.id === UI.sec); a.satirlar.splice(a.satirlar.indexOf(l), 1); UI.sec = null; UI.haber = {yazi:`${URUNLER[l.u].ad} silindi`, geri}; },
  ikram() { const a = A(), l = a.satirlar.find(l => l.id === UI.sec); if (odenmis(a, l)) { UI.haber = {yazi:'Önce alınan ödemeyi silin'}; return; } l.ikram = !l.ikram; },
  satirNot() { UI.notAcik = !UI.notAcik; UI.tus = null; }, satirHazirNot(t) { const l = A().satirlar.find(l => l.id === UI.sec), n = l.not ? l.not.split(', ') : []; l.not = (n.includes(t) ? n.filter(x => x !== t) : [...n, t]).join(', '); },
  birDaha() { const a = A(), l = a.satirlar.find(l => l.id === UI.sec); UI.sec = null; a.satirlar.push({...l, id:'s'+(++sayac), adet:1, tur:null, ikram:false, ind:0, secim:JSON.parse(JSON.stringify(l.secim))}); UI.eklendi = true; topla(a); },
  iptalAdet(n) { UI.iptalAdet = +n; },
  iptal(sebep) { const a = A(), l = a.satirlar.find(l => l.id === UI.sec), n = Math.min(UI.iptalAdet, l.adet), od = odenmis(a, l), geri = sakla();
    if (l.adet - od < n) { UI.haber = {yazi:'Önce alınan ödemeyi silin'}; return; }
    // Ödenen adetler satırda kalır; numaraları yeni adede göre yeniden dizilir.
    Object.keys(a.odendi).filter(k => k.startsWith(l.id + '-')).forEach((k, i) => { const y = l.id + '-' + i; if (y === k) return; delete a.odendi[k]; a.odendi[y] = 1; a.odemeler.forEach(o => o.kalem = o.kalem.map(x => x === k ? y : x)); });
    if (n < l.adet) { l.adet -= n; a.satirlar.splice(a.satirlar.indexOf(l)+1, 0, {...l, id:'s'+(++sayac), adet:n, iptal:sebep}); } else l.iptal = sebep;
    UI.sec = null; UI.haber = {yazi:`${n > 1 ? n+' ' : ''}${URUNLER[l.u].ad} iptal edildi`, geri}; },
  panel(p) { UI.tus = null; UI.sec = null; topla(A()); UI.haber = null; UI.panel = UI.panel === p ? null : p; },
  kisi(n) { A().kisi = A().kisi === +n ? 0 : +n; UI.panel = null; }, hazirNot(t) { const a = A(); a.not = a.not ? a.not + ', ' + t : t; UI.panel = null; },
  tasi() { if (!A().satirlar.length) { UI.haber = {yazi:'Taşınacak sipariş yok'}; return; } UI.sec = null; topla(A()); UI.tasi = UI.masa; UI.ekran = 'masalar'; },
  tasiVazgec() { const m = UI.tasi; UI.tasi = null; ac(m); },
  indirim(n) { const a = A(); a.indirim = +n; if (!+n) { a.sebep = ''; UI.panel = null; } },
  sebep(t) { A().sebep = t; UI.panel = null; },
  yazdir() { const a = A(); if (!a.satirlar.length) return; if (yeniler(a).length) { UI.haber = {yazi:'Önce mutfağa gönderin'}; return; } a.istendi = true; a.basilan = toplam(a); UI.haber = {yazi:'Hesap yazıcıya gönderildi'}; },
  gonder() { const a = A(); if (!yeniler(a).length || UI.masa === 'hizli') return; const id = UI.masa, ad = masaAd(id); if (!gonder(a)) return;
    S.sonuc = {bilgi:`${ad} mutfağa gönderildi` + (hesapDurum(a) === 'Hesap değişti' ? '. Hesap değişti, yeniden yazdırın' : ''), git:id}; masalaraDon(); },
  beklet() { if (!A().satirlar.length) { UI.haber = {yazi:'Bekletilecek ürün yok'}; return; } bekletYap(); UI.adisyonda = false; UI.panel = null; UI.haber = null; },
  bekleyenAc(i) { const b = S.bekleyen.splice(+i, 1)[0]; S.adisyon.hizli = JSON.parse(b.a); UI.haber = null; },
  bosalt() { const ad = masaAd(UI.masa), geri = sakla(); delete S.adisyon[UI.masa]; UI.masa = null; masalaraDon(); S.sonuc = {bilgi:`${ad} boşaltıldı`, geri}; },
  odeme() { if (kalan(A()) > 0) odemeAc(); }, odemeKapat() { UI.ekran = 'satis'; UI.haber = null; UI.tus = null; },
  verilenGir() { if (kalan(A()) <= 0) return; odemeAc(); UI.tus = {hedef:'tutar', v:''}; },
  nakit(v) { ode('Nakit', v === 'tam' ? undefined : +v); }, kart() { ode('Kart'); }, yol(y) { ode(y); }, dokum() { UI.dokum = !UI.dokum; },
  tekrar(n) { tekrarla(n === 'icecek'); },
  kalem(k) { UI.oran = 1; UI.nAcik = false; if (UI.tus?.hedef === 'tutar') UI.tus.v = ''; const g = kalemGrup(A()).find(g => g.k.includes(k)); if (g.k.length === 1 && UI.kalem[k]) return void delete UI.kalem[k]; const bos = g.k.find(x => !UI.kalem[x]); if (bos) UI.kalem[bos] = 1; },
  kalemAz(k) { const g = kalemGrup(A()).find(g => g.k.includes(k)), s = g.k.filter(x => UI.kalem[x]); delete UI.kalem[s.pop()]; },
  oran(n) { UI.kalem = {}; UI.tus = null; UI.nAcik = false; UI.oran = +n; }, nAc() { UI.nAcik = !UI.nAcik; UI.tus = null; },
  tutarGir() { UI.nAcik = false; UI.tus = UI.tus?.hedef === 'tutar' ? null : {hedef:'tutar', v:''}; },
  tus(t) { if (!UI.tus) UI.nAcik = false; const x = UI.tus ||= {hedef:'tutar', v:''}, sinir = {tutar:9, adet:3, bahsis:2}[x.hedef]; let g = x.v; if (t === 'sil') g = g.slice(0, -1); else if (t === ',') { if (x.hedef === 'tutar' && g && !g.includes(',')) g += ','; } else if (!/,\d\d$/.test(g) && g.length < sinir) g += t; x.v = g;
    if (x.hedef === 'adet') A().satirlar.find(l => l.id === UI.sec).adet = Math.max(1, +g || 1); if (x.hedef === 'bahsis') UI.bahsis = +g || 0; },
  bahsis(n) { UI.tus = null; UI.bahsis = UI.bahsis === +n ? 0 : +n; }, bahsisGir() { UI.nAcik = false; UI.tus = UI.tus?.hedef === 'bahsis' ? null : {hedef:'bahsis', v:''}; },
  odemeler() { UI.odemelerAcik = !UI.odemelerAcik; },
  odemeSil(i) { const geri = sakla(), a = A(), o = a.odemeler.splice(+i, 1)[0]; o.kalem.forEach(k => delete a.odendi[k]); UI.haber = {yazi:`${o.yol} ödemesi silindi`, geri}; },
  adisyonda() { UI.adisyonda = true; }, menuye() { UI.adisyonda = false; UI.panel = null; },
  diger() { UI.donus = UI.ekran; UI.ekran = 'diger'; }, digerKapat() { UI.ekran = UI.donus; },
  islev(ad) {
    if (ad === 'Koyu görünüm') { const d = document.documentElement.dataset; d.tema = d.tema === 'koyu' ? '' : 'koyu'; UI.ekran = UI.donus; return; }
    if (ad === 'Adisyon solda') { document.body.classList.toggle('sol'); UI.ekran = UI.donus; return; }
    if (ad === 'Klavye kısayolları') { UI.digerHaber = 'F2 ara, F4 hızlı satış, F6 taşı, F7 ödeme, F8 nakit tam, F9 kart, F10 mutfağa gönder, Esc geri. “3*çay” üç çay ekler. Masa için “5” ya da “T5”, Enter.'; return; }
    if (ad === 'Masa birleştir' && UI.masa) return eylem.tasi();
    if (ad === 'Hesap isteğini geri al' && UI.masa) { A().istendi = false; UI.ekran = UI.donus; return; }
    if (ad === 'Adisyonu iptal et' && UI.masa) { UI.ekran = 'satis'; UI.sec = null; UI.panel = 'iptal'; return; }
    if (SAYFA[ad]) { if (UI.masa) { UI.sec = null; topla(A()); if (bosMu(A())) delete S.adisyon[UI.masa]; } return sayfayaGit(SAYFA[ad]); }
    UI.digerHaber = `“${ad}” bu örnekte kapalı.`;
  },
  adisyonIptal(s) { const geri = sakla(), ad = masaAd(UI.masa); delete S.adisyon[UI.masa]; UI.masa = null; masalaraDon(); S.sonuc = {bilgi:`${ad} iptal edildi: ${s.toLocaleLowerCase('tr')}`, geri}; },
  kapat() { const geri = sakla(), ad = masaAd(UI.masa); delete S.adisyon[UI.masa]; UI.masa = null; masalaraDon(); S.sonuc = {bilgi:`${ad} kapatıldı`, geri}; },
  fis() { S.sonuc.fis = true; }
};

/* ---------- çizim ---------- */
const d = (e, v, ic, sinif='', ek='') => `<button data-e="${e}" data-v="${kac(v ?? '')}" class="${sinif}" ${ek}>${ic}</button>`;
const KAT_IKON = ['corba','salata','ara','izgara','burger','pizza','kahvalti','tost','tatli','pastane','kahve','buzlu','cay','mesrubat'];
function masalarCiz() {
  const tas = UI.tasi, hz = S.adisyon.hizli, hn = hz ? hz.satirlar.reduce((t, l) => t + l.adet, 0) : 0;
  const bek = TEL && performance.now() - sonBitis < 2000, hizli = d('hizli','', ik('kasa') + `<span>Hızlı satış${hn ? `<small>${hn} ürün, ${tl(kalan(hz))}</small>` : ''}${S.bekleyen.length ? `<small>${S.bekleyen.length} bekliyor</small>` : ''}</span>`, 'dolu hizli', tas || bek ? 'disabled' : '');
  let h = TEL ? `<header class="ust"><img class="marka" src="../logo/roofpos-logo-beyaz.svg" alt="Roof POS"><span id="saat">${saat()}</span>${d('diger','', ik('diger'), 'simge', 'aria-label="Diğer"')}</header>`
    : `<nav class="ray" aria-label="Ana menü"><img class="marka" src="../logo/roofpos-logo-beyaz.svg" alt="Roof POS">${hizli}${d('islev','Paket servis', ik('paket') + 'Paket servis')}${d('islev','Son satışlar', ik('son') + 'Son satışlar')}${d('diger','', ik('diger') + 'Diğer')}<span id="saat">${saat()}</span></nav>`;
  h += '<div id="plan">';
  for (const b of ['Salon','Teras']) {
    const l = MASALAR.filter(m => m.bolum === b), n = l.filter(m => !bosMu(S.adisyon[m.id])).length;
    h += `<h2>${b} <small>${n} / ${l.length} dolu</small></h2><div class="bolum">` + l.map(m => {
      const a = S.adisyon[m.id], dolu = !bosMu(a), bos = dolu && !a.satirlar.length;
      const durum = !dolu ? '' : yeniler(a).length ? 'Gönderilmedi' : a.cagri || hesapDurum(a);
      const bilgi = !dolu ? '' : TEL && durum ? `<span class="soz">${a.cagri && !yeniler(a).length ? 'Çağırıyor' : durum}</span>` : [bos && '<span>Açık</span>', a.dk && `<span>${ik('saat')}${a.dk} dk</span>`, a.kisi && `<span>${ik('kisi')}${a.kisi}<i> kişi</i></span>`].filter(Boolean).join('');
      const ic = `<span class="no">${m.no}</span>` + (dolu ? `<span class="garson">${bos ? '' : a.garson}</span><b class="tutar">${bos ? '' : kisaTl(kalan(a))}</b><span class="durum">${durum ? ik(yeniler(a).length ? 'mutfak' : a.cagri ? 'cagri' : 'hesap') + durum : ''}</span><small>${bilgi}</small>` : '');
      return d('masa', m.id, ic, 'masa' + (dolu ? ' dolu-masa' : '') + (durum ? ' bekler' : ''), `aria-label="${m.ad}${dolu ? ', ' + tl(kalan(a)) + (durum ? ', ' + durum : '') : ', boş'}" ${tas === m.id ? 'disabled' : ''}`);
    }).join('') + '</div>';
  }
  h += '</div><footer class="alt">' + (tas ? `<div class="sonuc-satir tasiyor" role="status">${ik('tasi')}<span><b>${masaAd(tas)} nereye?</b><small>Dolu masa seçilirse birleşir</small></span>${d('tasiVazgec','','Vazgeç','yazi')}</div>`
    : (S.sonuc ? sonucSatir() : '') + (TEL ? hizli : '')) + '</footer>';
  const kay = $('#plan')?.scrollTop || 0; $('#masalar').innerHTML = h; $('#plan').scrollTop = kay;
  if (bek) setTimeout(() => { if (!UI.tasi) $('#masalar .hizli')?.removeAttribute('disabled'); }, 2000 - performance.now() + sonBitis);
}
const fisDug = s => d('fis','', ik('yazici') + (s.fis ? 'Fiş gönderildi' : 'Fiş yazdır'),'yazi', s.fis ? 'disabled' : '');
const geriDug = v => d('geriAl', v, ik('geriAl') + 'Geri al', 'yazi');
function sonucSatir() {
  const s = S.sonuc, geri = s.geri ? geriDug('s') : '';
  if (s.bilgi) return `<div class="sonuc-satir${geri ? '' : ' yalin'}" role="status"><span>${kac(s.bilgi)}</span>${geri}${s.git && !TEL && S.adisyon[s.git] ? d('adisyonuAc', s.git, 'Adisyonu aç', 'yazi') : ''}</div>`;
  return `<div class="sonuc-satir" role="status">${s.ustu ? `<span class="ustu">Para üstü <b>${tl(s.ustu)}</b></span>` : ''}<span>${s.uyari || `${s.masa} ödendi`}<small>${s.yol} ${tl(s.verilen)}</small></span>${geri}${fisDug(s)}</div>`;
}
// Satış ekranında son ödemenin tek satırlık izi
const sonOdemeSatiri = () => S.sonuc?.yol ? `<div class="haber" role="status"><span>${S.sonuc.hizli && S.sonuc.ustu ? `Para üstü <b>${tl(S.sonuc.ustu)}</b>` : `${S.sonuc.masa} ödendi${S.sonuc.ustu ? `, para üstü <b>${tl(S.sonuc.ustu)}</b>` : ''}`}</span>${geriDug('s')}</div>` : '';
// Fotoğraf kararı kategoriye aittir: ürünlerin en az %70'inde fotoğraf varsa küçük fotoğraf görünür. Kutu fotoğrafsız da tamdır, boş yer ayrılmaz.
const fotolu = l => l.filter(u => u.foto).length >= l.length * .7;
const liste = l => { const f = fotolu(l); return `<div class="liste">${l.map(u => urunHucre(u, f)).join('')}</div>`; };
const urunHucre = (u, f) => `<button class="urun" data-e="urun" data-v="${u.id}" ${u.yok ? 'disabled' : ''} aria-label="${u.ad}"><span class="ad">${u.ad}</span><span class="fiyat">${u.yok ? 'Tükendi' : kisaTl(u.fiyat)}</span>${f && u.foto ? `<img src="${u.foto}" alt="" loading="lazy" decoding="async" draggable="false">` : ''}<span class="kac" data-kac="${u.id}"></span></button>`;
function menuKur() {
  $('#menu').innerHTML = `<h2 data-k="-1">Sık satılanlar</h2>${liste(SIK.map(urunAd))}` +
    MENU.map((m, i) => `<h2 data-k="${i}">${m[0]}</h2>${liste(Object.values(URUNLER).filter(u => u.kat === i))}`).join('') + '<div id="sonsuz"></div>';
  $('#menu').addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true); // açılmayan fotoğraf iz bırakmaz
  $('#araIkon').innerHTML = ik('ara_');
  $('#kat').innerHTML = d('geriMasalar','', ik('geri') + '<span>Masalar</span>','geri') + d('kategori',-1, ik('sik') + '<span>Sık satılanlar</span>') + MENU.map((m, i) => d('kategori', i, ik(KAT_IKON[i]) + `<span>${m[0]}</span>`)).join('');
  $('#menu').addEventListener('scroll', () => { if (!kilit) katIsaretle(); }, {passive:true});
}
let kilit = 0;
function menuKonum(k) {
  requestAnimationFrame(() => { const m = $('#menu'), h = m.querySelector(`h2[data-k="${k}"]`); m.scrollTop = k === -1 ? 0 : h.offsetTop - m.offsetTop; katIsaretle(k); kilit = 1; setTimeout(() => kilit = 0, 60); });
}
function katIsaretle(k) {
  const m = $('#menu'); if (k === undefined) { k = -1; m.querySelectorAll('h2').forEach(h => { if (h.offsetTop - m.offsetTop <= m.scrollTop + 60) k = +h.dataset.k; }); }
  document.querySelectorAll('#kat [data-e=kategori]').forEach(b => { const s = +b.dataset.v === k; b.classList.toggle('acik', s); b.setAttribute('aria-current', s); });
}
const sade = s => s.toLocaleLowerCase('tr').replace(/[ıîiğüûşöçâ]/g, c => ({'ı':'i','î':'i','i':'i','ğ':'g','ü':'u','û':'u','ş':'s','ö':'o','ç':'c','â':'a'}[c])).replace(/̇/g, '');
// "3*çay", "3x çay": baştaki sayı adettir
function carpan(v) { const m = v.match(/^\s*(\d{1,3})\s*[x×*]\s*(.*)$/i); return m ? {n:Math.max(1, +m[1]), m:m[2]} : {n:1, m:v}; }
function ara(m) {
  m = carpan(m).m;
  const t = sade(m.trim()).split(/\s+/); if (!t[0]) return [];
  return Object.values(URUNLER).map(u => { const a = sade(u.ad), k = a.split(/[\s(]+/); if (!t.every(x => a.includes(x))) return null; return {u, p: a.startsWith(t[0]) ? 0 : t.every(x => k.some(w => w.startsWith(x))) ? 1 : 2}; })
    .filter(Boolean).sort((a, b) => a.p - b.p).map(x => x.u);
}
function aramaCiz() {
  const v = $('#arama').value, l = ara(v), var_ = !!carpan(v).m.trim();
  $('#sonuclar').hidden = !var_ || UI.ekran !== 'satis'; $('#menu').hidden = var_ || UI.ekran !== 'satis';
  if (var_) $('#sonuclar').innerHTML = l.length ? liste(l.slice(0, 36)) : `<p class="bos">“${kac(v)}” adlı ürün yok.</p>`;
  sayilar();
}
function aramaTemizle() { const i = $('#arama'); if (i.value) { i.value = ''; } i.blur(); aramaCiz(); }
function sayilar() {
  const n = {}; if (A()) yeniler(A()).forEach(l => n[l.u] = (n[l.u]||0) + l.adet);
  document.querySelectorAll('[data-kac]').forEach(e => { const v = String(n[e.dataset.kac] || ''); if (e.textContent !== v) { e.textContent = v; e.parentNode.classList.toggle('var', !!v); } });
}
function secenekler(l) {
  return (URUNLER[l.u].sec || []).map((g, i) => `<div class="secenek${g.s.length === 3 ? ' uclu' : g.s.some(s => s[0].split(' ').some(w => w.length > 7)) ? ' uzun' : ''}" role="group" aria-label="${g.ad}">` + g.s.map((s, k) => {
    const ac = (l.secim[i]||[]).includes(k), ilk = g.tek && !g.zorunlu && k === 0;
    return d('secenek', i+'.'+k, s[0] + (s[1] ? `<small>+₺${s[1]}</small>` : ''), ac ? (ilk ? 'ilk' : 'acik') : '', `aria-pressed="${ac}"`); }).join('') + '</div>').join('');
}
function satirCiz(l) {
  const sec = UI.sec === l.id, u = URUNLER[l.u], od = odenmis(A(), l), alt = [secimYazi(l), l.not, l.ind ? `%${String(l.ind).replace('.', ',')} indirim` : ''].filter(Boolean).join(', '), ek = l.tur === null && eksik(l);
  let h = d('satir', l.id, `<span class="adet">${l.adet}</span><span class="ad"><span>${u.ad}</span>${alt ? `<small>${kac(alt)}</small>` : ''}${ek ? `<small class="eksik">${ek} seçilmedi</small>` : ''}${od ? `<small>${od === l.adet ? 'Ödendi' : od + ' ödendi'}</small>` : ''}${l.iptal ? `<small>İptal: ${l.iptal.toLocaleLowerCase('tr')}</small>` : ''}</span><span class="fiyat">${l.ikram && !l.iptal ? 'İkram' : tl(l.iptal ? birim(l)*l.adet : tutar(l))}</span>`,
    'satir' + (l.tur === null ? ' yeni' : '') + (l.iptal ? ' iptal' : '') + (sec ? ' sec' : '') + (sec && UI.eklendi ? ' geldi' : ''), l.iptal ? 'disabled' : `aria-expanded="${sec}"`);
  if (!sec) return h;
  if (l.tur === null) {
    h += `<div class="acilan">${secenekler(l)}<div class="kucuk"><span class="adimlar">${d('eksi','', ik('eksi'),'adim',`aria-label="Azalt" ${l.adet < 2 ? 'disabled' : ''}`)}${d('adetGir','', l.adet, 'sayi' + (UI.tus ? ' acik' : ''), 'aria-label="Adet yaz"')}${d('arti','', ik('arti'),'adim','aria-label="Artır"')}</span><span class="sag">${d('satirNot','','Not', UI.notAcik ? 'acik' : '')}${TEL && !UI.adisyonda ? '' : d('ikram','', l.ikram ? 'İkramı kaldır' : 'İkram')}${d('sil','', ik('sil'), 'simge', 'aria-label="Sil"')}</span></div>${UI.tus?.hedef === 'adet' ? tuslar() : ''}${UI.notAcik ? `<textarea class="not" id="satirNot" rows="1" placeholder="Mutfağa not">${kac(l.not)}</textarea><div class="secenek iki">${['Önce gelsin','Sonra gelsin','Ayrı tabakta','Paket olsun'].map(t => d('satirHazirNot', t, t, l.not.split(', ').includes(t) ? 'acik' : '')).join('')}</div>` : ''}</div>`;
  } else {
    h += `<div class="acilan"><div class="secenek iki">${d('birDaha','','Bir tane daha')}${d('ikram','', l.ikram ? 'İkramı kaldır' : 'İkram')}</div>` +
      (l.adet > 1 ? `<div class="secenek iki">${[1, l.adet].map(n => d('iptalAdet', n, n === 1 ? '1 adet' : `Hepsi (${n})`, UI.iptalAdet === n ? 'ilk' : '')).join('')}</div>` : '') +
      `<p>İptal sebebi</p><div class="secenek iki">${['Müşteri vazgeçti','Yanlış girildi','Mutfakta kalmadı','Zayi'].map(s => d('iptal', s, s)).join('')}</div></div>`;
  }
  return h;
}
function tekrarDug(a, t) {
  const l = a.satirlar.filter(l => l.tur === t && !l.iptal), ic = l.filter(l => URUNLER[l.u].tur === 'icecek').length;
  if (!l.length) return ''; return `<span class="sag">${ic && ic < l.length ? '<span class="etiket">Tekrarla</span>' + d('tekrar','icecek','İçecekler','yazi') + d('tekrar','hepsi','Hepsi','yazi') : d('tekrar','hepsi','Tekrarla','yazi')}</span>`;
}
function panelCiz(a) {
  if (UI.panel === 'kisi') return `<h2>Kişi sayısı</h2><div class="secenek">${[...Array(15)].map((_, i) => d('kisi', i+1, i+1, a.kisi === i+1 ? 'acik' : '')).join('')}${d('kisi', a.kisi+5, '+5', a.kisi > 15 ? 'acik' : '', 'aria-label="Beş kişi ekle"')}</div>`;
  if (UI.panel === 'not') return `<h2>Adisyon notu</h2><textarea class="not" id="adNot" rows="3" placeholder="Not yazın">${kac(a.not)}</textarea><p>Hazır notlar</p><div class="secenek iki">${['Doğum günü','Acelesi var','Alerjisi var','Bebek sandalyesi','Ayrı hesap','İçecekler önce'].map(t => d('hazirNot', t, t)).join('')}</div>`;
  if (UI.panel === 'indirim') return `<h2>Hesaba indirim</h2><div class="secenek">${[5,10,15,20,25,30,50,0].map(n => d('indirim', n, n ? '%'+n : 'Yok', n && a.indirim === n ? 'acik' : '')).join('')}</div>` +
    (a.indirim ? `<p>Sebep (isteğe bağlı)</p><div class="secenek iki">${['Sürekli müşteri','Bekleme telafisi','Personel','Yönetici kararı'].map(t => d('sebep', t, t, a.sebep === t ? 'acik' : '')).join('')}</div>` : '');
  if (UI.panel === 'iptal') return `<h2>Adisyonun tamamını iptal et</h2><p>Sebep seçilince iptal edilir.</p><div class="secenek iki">${['Müşteri vazgeçti','Yanlış girildi','Mutfakta kalmadı','Deneme'].map(t => d('adisyonIptal', t, t)).join('')}</div>`;
}
const tuslar = () => `<div class="tuslar">${['1','2','3','4','5','6','7','8','9', !UI.tus || UI.tus.hedef === 'tutar' ? ',' : '','0','sil'].map(k => d('tus', k, k === 'sil' ? ik('silTus') : k, '', k === 'sil' ? 'aria-label="Sil"' : k ? '' : 'disabled')).join('')}</div>`;
const nakitGrup = (t, tutarla, yazi='Nakit tam') => `<div class="grup nakit" role="group" aria-label="Nakit">${d('nakit','tam',yazi,'ana', t > 0 ? '' : 'disabled')}${(t > 0 ? banknot(t) : []).slice(0, t >= 1000 ? 2 : 3).map(v => d('nakit', v, kisaTl(v), '', `aria-label="Nakit ${v} verildi"`)).join('')}${tutarla ? d('verilenGir','','Tutar','', 'aria-label="Verilen tutarı yaz"') : ''}</div>`;
const haberCiz = () => UI.haber ? `<div class="haber" role="status"><span>${kac(UI.haber.yazi)}</span>${UI.haber.geri ? geriDug('h') : ''}</div>` : '';
function yanCiz() {
  const a = A(), hizli = UI.masa === 'hizli', y = yeniler(a), t = kalan(a), hd = hesapDurum(a);
  if (UI.ekran === 'odeme') return hesapCiz(a);
  const is = (e, v, i, ad, ac) => d(e, v, ik(i) + `<span>${ad}</span>`, ac ? 'acik' : '');
  let h = `<header class="bas">${TEL ? d('menuye','', ik('geri'), 'simge', 'aria-label="Menüye dön"') : ''}<h1>${masaAd(UI.masa)}</h1><small>${a.turlar.length && !hizli ? [a.garson, a.dk && a.dk + ' dk'].filter(Boolean).join(', ') : ''}</small></header><div class="isler">` +
    (hizli ? '' : is('panel','kisi','kisi', a.kisi ? `${a.kisi} kişi` : 'Kişi', UI.panel === 'kisi')) + is('panel','not','not','Not', UI.panel === 'not') + (hizli ? is('beklet','','beklet','Beklet') : is('tasi','','tasi','Taşı')) + is('panel','indirim','yuzde','İndirim', UI.panel === 'indirim') + (hizli ? '' : is('yazdir','','yazici','Yazdır')) + is('diger','','diger','Diğer') + '</div>';
  if (UI.panel) h += `<div class="panel">${panelCiz(a)}</div>`;
  else {
    h += '<div id="satirlar">' + (a.not ? `<div class="notu">${ik('not')}<span>${kac(a.not)}</span></div>` : '');
    const son = Math.max(-1, ...a.satirlar.filter(l => l.tur !== null && !l.iptal).map(l => l.tur));
    a.turlar.forEach((s, i) => { const l = a.satirlar.filter(l => l.tur === i); if (l.length) h += `<div class="tur"><span>${s} gönderildi</span>${i === son && !y.length ? tekrarDug(a, i) : ''}</div>` + l.map(satirCiz).join(''); });
    if (y.length) h += (hizli && !a.turlar.length ? '' : `<div class="tur"><b>Gönderilmedi</b></div>`) + y.map(satirCiz).join('');
    if (hizli && !a.satirlar.length) {
      const s = S.sonuc; if (s?.yol && s.hizli) h += `<div class="sonuc" role="status">${s.ustu ? `Para üstü<span class="buyuk">${tl(s.ustu)}</span>` : `Ödendi<span class="buyuk">${tl(s.alinan)}</span>`}<small>${s.yol} ${tl(s.verilen)}${s.ustu ? `, hesap ${tl(s.alinan)}` : ''}</small><div class="yaziler">${geriDug('s')}${fisDug(s)}</div></div>`;
      if (S.bekleyen.length) h += '<div class="tur"><b>Bekleyen satışlar</b></div>' + S.bekleyen.map((b, i) => { const x = JSON.parse(b.a); return d('bekleyenAc', i, `<span class="ad">${x.satirlar.map(l => `${l.adet} ${URUNLER[l.u].ad}`).join(', ')}<small>${b.saat}</small></span><span class="fiyat">${tl(kalan(x))}</span>`, 'satir'); }).join('');
    }
    h += '</div>' + (haberCiz() || (hizli && !a.satirlar.length ? '' : sonOdemeSatiri()) || (hd === 'Hesap değişti' && !UI.sec ? '<div class="haber"><span>Hesap değişti, yeniden yazdırın</span></div>' : ''));
  }
  const ara = araToplam(a), top = toplam(a), v = a.satirlar.length;
  h += `<footer class="odeme${v ? ' var' : ''}">` + (UI.dokum && v ? `<div class="cizelge"><span>Ara toplam</span><span class="sag">${tl(ara)}</span></div>` : '') +
    (a.indirim ? `<div class="cizelge"><span>İndirim %${a.indirim}</span><span class="sag">−${tl(ara - top)}</span></div>` : '') +
    (UI.dokum && v ? `<div class="cizelge"><span>KDV %10, fiyata dahil</span><span class="sag">${tl(yuvar(top - top/1.1))}</span></div><div class="cizelge"><span>Servis ücreti</span><span class="sag">Yok</span></div>` : '') +
    a.odemeler.map(o => `<div class="cizelge"><span>${o.yol} ile ödendi</span><span class="sag">−${tl(o.tutar)}</span></div>`).join('') +
    (v ? d('dokum','', `<span>${odenen(a) ? 'Kalan' : 'Toplam'}</span>${ik('ok')}<b class="sag">${tl(t)}</b>`, 'toplam', `aria-expanded="${UI.dokum}" aria-label="${odenen(a) ? 'Kalan' : 'Toplam'} ${tl(t)}, döküm"`) : `<div class="toplam"><span>Toplam</span><b class="sag">${tl(0)}</b></div>`);
  if (y.length && !hizli) h += `<div class="dugmeler">${d('gonder','', ik('mutfak') + 'Mutfağa gönder','dolu')}<div class="grup">${d('odeme','','Ödeme')}</div></div>`;
  else if (t > 0) h += `<div class="dugmeler">${nakitGrup(t, true)}<div class="grup kartli">${d('kart','', ik('kart') + 'Kart','acikrenk')}${d('odeme','', ik('bol') + 'Böl')}</div></div>`;
  else h += `<div class="dugmeler">${v && !y.length ? `<div class="grup">${d('kapat','','Adisyonu kapat')}</div>` : !v && !bosMu(a) ? `<div class="grup">${d('bosalt','','Masayı boşalt')}</div>` : ''}</div>`;
  return h + '</footer>';
}
const payDug = () => { const s = Object.keys(UI.kalem).length, tu = UI.tus?.hedef; return `<div class="duz" role="group" aria-label="Bölme">${[1,2,3,4].map(n => d('oran', n, n === 1 ? 'Tümü' : '1/'+n, UI.oran === n && !UI.nAcik && tu !== 'tutar' && !s ? 'acik' : '')).join('')}${d('nAc','', UI.oran > 4 ? '1/'+UI.oran : '1/n', UI.nAcik || UI.oran > 4 ? 'acik' : '', 'aria-label="Başka sayıya böl"')}${d('tutarGir','','Tutar', tu === 'tutar' ? 'acik' : '')}</div>`; };
const bahsisDug = () => { const tu = UI.tus?.hedef, baska = UI.bahsis && ![5,10,15].includes(UI.bahsis); return `<div class="duz bahsis" role="group" aria-label="Bahşiş"><span>Bahşiş</span>${[5,10,15].map(n => d('bahsis', n, `%${n}`, UI.bahsis === n && tu !== 'bahsis' ? 'acik' : '')).join('')}${d('bahsisGir','', baska ? '%'+UI.bahsis : 'Başka', tu === 'bahsis' || baska ? 'acik' : '')}</div>`; };
const kacaBol = () => `<div class="secenek onalti" role="group" aria-label="Kaç kişiye bölünecek">${[...Array(16)].map((_, i) => d('oran', i+5, '1/' + (i+5), UI.oran === i+5 ? 'acik' : '')).join('')}</div>`;
const silDug = (x, i) => d('odemeSil', i, 'Sil','yazi',`aria-label="${x.yol} ödemesini sil"`);
// Sol taraf neyin ödendiğini, koyu taraf nasıl ödendiğini söyler. Telefonda hepsi alttaki koyu bölümdedir.
function hesapCiz(a) {
  const s = hesap(), kal = kalan(a), top = toplam(a), ka = s.t > 0 ? '' : 'disabled', n = a.odemeler.length, acik = UI.nAcik || UI.tus;
  const satir = (x, y, k='') => `<div class="cizelge"><span>${x}</span>${k}<span class="sag">${y}</span></div>`;
  const oSatir = (x, i) => satir(x.yol, tl(x.tutar), silDug(x, i));
  const alinan = !TEL || !n ? '' : n === 1 ? oSatir(a.odemeler[0], 0) : `<div class="cizelge"><span>${n} ödeme, ${tl(odenen(a))}</span><span class="sag">${d('odemeler','', UI.odemelerAcik ? 'Gizle' : 'Göster', 'yazi', `aria-expanded="${!!UI.odemelerAcik}"`)}</span></div>` + (UI.odemelerAcik ? a.odemeler.map(oSatir).join('') : '');
  const nakit = alindi('Nakit') ? `<div class="grup">${d('nakit','tam','Nakit alındı','','disabled')}</div>` : s.verilen ? `<div class="grup nakit">${d('nakit','tam',`Nakit ${tl(s.verilen)}`,'ana')}</div>` : nakitGrup(s.al, false, `Nakit ${tl(s.al)}`);
  return `<div class="hesap"><div class="alinacak"><span>Alınacak</span><span class="tutar">${tl(s.al)}</span></div>` +
    (s.verilen ? satir('Verilen', tl(s.verilen)) + `<div class="cizelge ustuSatir"><span>Para üstü</span><span class="sag">${tl(yuvar(s.verilen - s.al))}</span></div>` : '') +
    (s.b ? satir('Bahşiş', tl(s.b)) : '') + (top !== s.al ? satir('Toplam', tl(top)) : '') + (!TEL && n ? satir('Ödenen', tl(odenen(a))) : '') + alinan +
    (n && kal !== s.al ? satir('Kalan', tl(kal)) : '') +
    // Kasada tuşlar hep açıktır; telefonda yer için istenince açılır.
    `</div>${TEL && !acik ? haberCiz() : ''}<div class="girisler">${TEL && UI.nAcik ? kacaBol() : UI.tus || !TEL ? tuslar() : ''}</div>` +
    `<footer class="odeme var${acik ? ' giriste' : ''}${UI.tus?.hedef === 'bahsis' ? ' bahsiste' : ''}">${TEL ? payDug() + bahsisDug() : ''}` +
    `<div class="duz son">${['Yemek kartı','Karekod','Cari'].map(y => d('yol', y, alindi(y) ? 'Alındı' : y, '', alindi(y) ? 'disabled' : ka)).join('')}</div>` + nakit +
    `<div class="grup">${alindi('Kart') ? d('kart','','Kart alındı','','disabled') : d('kart','', ik('kart') + `Kart ${tl(s.al)}`,'acikrenk',ka)}</div></footer>`;
}
function kalemlerCiz() {
  const a = A(), n = a.odemeler.length;
  $('#kalemler').innerHTML = `<header class="kalemBas">${d('odemeKapat','', ik('geri'),'simge','aria-label="Adisyona dön"')}<h1>${masaAd(UI.masa)}</h1><small>Ödenecek ürünleri seçin</small></header><div class="kalemListe">` + kalemGrup(a).map(({l, o, k}) => { const n = k.filter(x => UI.kalem[x]).length, cok = k.length > 1, alt = [secimYazi(l), l.not].filter(Boolean).join(', ');
    return `<div class="kalemSatir${n ? ' sec' : ''}${o ? ' odendi' : ''}">` + d('kalem', k[0], `<i>${cok && n ? n : ''}</i><span>${cok ? k.length + ' ' : ''}${URUNLER[l.u].ad}${alt ? `<small>${kac(alt)}</small>` : ''}</span><span class="sag">${o ? 'Ödendi' : (cok && !n ? '<em>tanesi</em> ' : '') + tl(tane(l) * (n || 1))}</span>`, 'kalem' + (n ? ' sec' : '') + (cok ? ' cok' : '') + (o ? ' odendi' : ''), `aria-pressed="${!!n}" ${o ? 'disabled' : ''}`) + (cok && n ? d('kalemAz', k[0], ik('eksi'), 'az', 'aria-label="Bir azalt"') : '') + '</div>'; }).join('') + '</div>' +
    (TEL ? '' : `<div class="kalemAlt">${n ? `<div class="alinanlar">${n > 4 ? `<p>${n} ödeme alındı</p>` : ''}<div>${a.odemeler.map((x, i) => `<span class="alinan"><span>${x.yol}</span><b>${tl(x.tutar)}</b>${silDug(x, i)}</span>`).join('')}</div></div>` : ''}${haberCiz()}${UI.nAcik ? kacaBol() : ''}${payDug()}${bahsisDug()}</div>`);
}
function telAltCiz() {
  const a = A(), y = yeniler(a), n = y.reduce((t, l) => t + l.adet, 0), hizli = UI.masa === 'hizli', sec = a.satirlar.find(l => l.id === UI.sec);
  const v = a.satirlar.length;
  $('#telAlt').innerHTML = (v || !hizli ? d('adisyonda','', v ? `<b>${tl(kalan(a))}</b><small>${n ? `${n} yeni, adisyonu aç` : 'Adisyonu aç'}</small>` : `<span>Kişi, not, diğer</span>`, 'git', 'aria-label="Adisyon"') : S.bekleyen.length ? d('adisyonda','',`${S.bekleyen.length} bekleyen satış`,'git') : '') +
    (hizli ? (n ? d('adisyonda','','Ödeme','dolu') : '') : n ? d('gonder','', ik('mutfak') + 'Gönder','dolu') : v ? d('adisyonda','','Ödeme','acikrenk') : '');
  $('#telAlt').hidden = !$('#telAlt').innerHTML;
  const son = Math.max(-1, ...a.satirlar.filter(l => l.tur !== null && !l.iptal).map(l => l.tur)), s = $('#serit');
  const hs = hizli && S.sonuc?.yol && S.sonuc.hizli && S.sonuc.ustu && !UI.haber;
  let h = haberCiz();
  if (hs && !v) h = `<div class="telUstu" role="status"><span>Para üstü</span><b>${tl(S.sonuc.ustu)}</b><div>${geriDug('s')}${fisDug(S.sonuc)}</div></div>`;
  else if (sec && sec.tur === null) h += (hs ? sonOdemeSatiri() : '') + satirCiz(sec); else if (!UI.haber && S.sonuc?.yol) h = sonOdemeSatiri(); else if (son >= 0 && !n && !UI.haber) h = `<div class="tur"><span></span>${tekrarDug(a, son)}</div>`;
  s.innerHTML = h; s.hidden = !h || UI.ekran === 'odeme';
}
function digerCiz() {
  $('#diger').innerHTML = `<header class="ust digerBas">${d('digerKapat','', ik('geri'),'simge','aria-label="Kapat"')}<h1>Diğer</h1></header><p class="durum" role="status" ${UI.digerHaber ? '' : 'hidden'}>${UI.digerHaber || ''}</p><div class="islevler">` +
    DIGER.filter((g, i) => i > 1 || UI.masa).map(g => `<div><h2>${g[0]}</h2>${g[1].map(x => d('islev', x, x + (SAYFA[x] ? ik('ileri') : ''))).join('')}</div>`).join('') + '</div>';
}
let sonMasa = null;
function ciz() {
  const f = document.activeElement, odak = f?.dataset?.e ? `[data-e="${f.dataset.e}"][data-v="${CSS.escape(f.dataset.v)}"]` : null;
  cizIc(); UI.eklendi = false;
  // Klavyeyle gezen kişi yeniden çizimden sonra aynı düğmede kalır.
  if (odak && document.activeElement === document.body) [...document.querySelectorAll(odak)].find(b => b.offsetParent && !b.disabled)?.focus({preventScroll:true});
}
function cizIc() {
  const e = UI.ekran, sat = e === 'satis' || e === 'odeme';
  document.body.classList.toggle('adisyonda', TEL && UI.adisyonda && e === 'satis'); document.body.classList.toggle('odemede', e === 'odeme');
  $('#masalar').hidden = e !== 'masalar'; $('#satis').hidden = !sat; $('#diger').hidden = e !== 'diger';
  if (e === 'masalar') masalarCiz();
  if (e === 'diger') digerCiz(); else UI.digerHaber = '';
  if (!sat) return;
  const kay = sonMasa === UI.masa ? $('#satirlar')?.scrollTop : undefined, ks = ($('.kalemListe')?.scrollTop || 0) + $('#kalemler').scrollTop, ilk = kay === undefined && !UI.panel; sonMasa = UI.masa;
  $('#yan').innerHTML = yanCiz(); $('#kalemler').hidden = e !== 'odeme'; $('#ara').hidden = $('#kat').hidden = e === 'odeme';
  aramaCiz(); $('#telAd').textContent = masaAd(UI.masa);
  if (e === 'odeme') { kalemlerCiz(); $(TEL ? '#kalemler' : '.kalemListe').scrollTop = ks; }
  if (TEL) telAltCiz();
  const l = $('#satirlar'); if (l) { l.scrollTop = kay ?? 0; const s = l.querySelector('.satir.sec'); if (s) { const p = s.nextElementSibling; const alt = p.offsetTop + p.offsetHeight - l.offsetTop - l.clientHeight; if (l.scrollTop < alt) l.scrollTop = alt; if (l.scrollTop > s.offsetTop - l.offsetTop) l.scrollTop = s.offsetTop - l.offsetTop; } else if (UI.eklendi || (ilk && yeniler(A()).length)) l.scrollTop = 1e6; }
}


/* ---------- girdi ---------- */
// Ekran değişince geç gelen ikinci basış yeni ekrandaki düğmeye geçmez.
// Ödeme ve gönderimden sonra 700 ms hiçbir yerde, öteki geçişlerde aynı noktada sayılmaz.
// Masa açılınca süre 450 ms: hızlı kasiyerin ilk ürün dokunuşu kaybolmasın.
// Telefonda "Hızlı satış" iş bitince parmağın altına gelir; 2 sn kapalı durur.
let gecis = {t:-1e9, x:0, y:0, hepsi:false, sure:700}; const yer = () => UI.ekran + UI.masa + UI.adisyonda;
document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-e]'); if (!b || b.disabled) return;
  const n = ev.timeStamp; /* parmağın değdiği an: yavaş çizim süreyi bozmaz */ if (ev.detail && n - gecis.t < gecis.sure && (gecis.hepsi || Math.hypot(ev.clientX - gecis.x, ev.clientY - gecis.y) < 48)) return;
  gecis.t = -1e9; // başka yere kabul edilen dokunuş bekçiyi kaldırır
  const {e, v} = b.dataset, o = yer(), bitiren = /^(nakit|kart|yol|gonder)$/.test(e), eski = sonBitis; if (bitiren) sonBitis = n;
  isle(e, v); if (bitiren && UI.ekran !== 'masalar') sonBitis = eski;
  if (yer() !== o) gecis = {t:n, x:ev.clientX, y:ev.clientY, hepsi:bitiren && UI.ekran === 'masalar', sure:e === 'masa' ? 450 : 700};
});
function isle(e, v) {
  if (e === 'islev' && UI.ekran === 'masalar') { S.sonuc = {bilgi:`${v} bu örnekte kapalı`}; ciz(); return; }
  const once = UI.masa && A() && A().odemeler.length && /^(iptal|ikram|indirim)$/.test(e) ? JSON.stringify(S) : null;
  if (!/^(nakit|kart|yol)$/.test(e)) sonOdeme.yol = null; // yeni bir seçim yapıldı: kilit açılır
  eylem[e](v);
  if (once && A() && kalan(A()) < 0) { S = JSON.parse(once); UI.haber = {yazi:'Önce alınan ödemeyi silin'}; UI.panel = null; }
  ciz();
  if (e === 'satirNot') $('#satirNot')?.focus();
  if (e === 'panel' && v === 'not') $('#adNot')?.focus();
}
document.addEventListener('input', ev => {
  if (ev.target.id === 'arama') aramaCiz();
  if (ev.target.id === 'adNot') A().not = ev.target.value;
  if (ev.target.id === 'satirNot') { const l = A().satirlar.find(l => l.id === UI.sec); l.not = ev.target.value; }
});
let rakam = '', rakamT;
document.addEventListener('keydown', ev => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const od = document.activeElement, yaz = /INPUT|TEXTAREA/.test(od.tagName), k = ev.key, bas = (e, v) => { ev.preventDefault(); if (!ev.repeat || e === 'tus') isle(e, v); };
  if (/^F([4-9]|10)$/.test(k)) { ev.preventDefault(); if (yaz && od.id !== 'arama') return; }
  if (k === 'F4') return bas('hizli');
  if (UI.ekran === 'masalar') {
    if (/^[\dtT]$/.test(k)) { rakam += k.toUpperCase(); clearTimeout(rakamT); rakamT = setTimeout(() => rakam = '', 1500); }
    if (k === 'Enter' && rakam) { const r = rakam; rakam = ''; if (MASALAR.some(m => m.id === r)) bas('masa', r); }
    if (k === 'Escape' && UI.tasi) bas('tasiVazgec'); return;
  }
  if (UI.ekran === 'diger') { if (k === 'Escape') bas('digerKapat'); return; }
  const odenir = UI.ekran === 'odeme' || UI.masa === 'hizli' || !yeniler(A()).length;
  if (k === 'F7') return bas('odeme'); if (k === 'F8' && odenir) return bas('nakit', 'tam'); if (k === 'F9' && odenir) return bas('kart');
  const rakamTusu = /^\d$/.test(k) ? k : k === ',' || k === '.' ? ',' : k === 'Backspace' ? 'sil' : null;
  if (UI.ekran === 'odeme') { if (k === 'Escape') return bas('odemeKapat'); if (rakamTusu) { if (!UI.tus) UI.tus = {hedef:'tutar', v:''}; bas('tus', rakamTusu); } return; }
  if (k === 'F10') return bas('gonder'); if (k === 'F6' && UI.masa !== 'hizli') return bas('tasi');
  if (UI.tus && !yaz && rakamTusu) return bas('tus', rakamTusu);
  if (k === 'F2') { ev.preventDefault(); $('#arama').focus(); return; }
  if (k === 'Escape') { if ($('#arama').value || od.id === 'arama') { aramaTemizle(); return; } if (UI.panel || UI.sec) { UI.panel = UI.sec = UI.tus = null; topla(A()); ciz(); return; } return bas('geriMasalar'); }
  if (k === 'Enter' && od.id === 'arama') { const u = ara($('#arama').value).find(u => !u.yok); if (u) bas('urun', u.id); return; }
  // Herhangi bir anda yazmaya başlamak arar.
  if (!yaz && k.length === 1 && /[\p{L}\d]/u.test(k)) $('#arama').focus();
});
dar.addEventListener('change', () => { TEL = telMi(); document.body.classList.toggle('telefon', TEL); ciz(); });
setInterval(() => { const s = $('#saat'); if (s) s.textContent = saat(); }, 2e4);
menuKur();
{ const m = q.get('masa'); if (m && MASALAR.some(x => x.id === m)) { history.replaceState(null, '', location.pathname); ac(m); } }
ciz();
