/** Bütün ekranlar: programı gerçekten gezer, her ekranı açık ve koyu görünümde kaydeder. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { istek, oturum } from './istemci.mjs';
import { anaDon, don, IS } from './ortam.mjs';
import { bekle, DAR, GENIS, hataGoruntusu, kapat, kaydet, kutu, otur, pencere, SAHNE, TEL } from './tarayici.mjs';
import { VERI } from './veri.mjs';

let v;
const oku = () => { v = JSON.parse(readFileSync(VERI, 'utf8')); };
/** Ekranda ne zaman çekilse kusur sayılacak yazılar: bağlantı uyarısı, hata, yükleniyor. */
const KIRLI = /Bağlantı zayıf|Çevrimdışı|Yükleniyor|Bir şeyler ters gitti|Tekrar dene|yüklenemedi|Sayfa bulunamadı/;

/** Bağlantı göstergesi "Çevrimiçi" olana kadar bekler: yoklama 2 saniyeyi geçince program uyarı gösterir. */
async function temiz(s) {
  for (let i = 0; i < 90; i++) {
    const m = await s.locator('body').innerText();
    const zayif = await s.getByLabel(/Bağlantı zayıf/).count();
    if (!KIRLI.test(m) && !zayif) return;
    await bekle(1500);
  }
  throw new Error(`ekran temizlenmedi: ${(await s.locator('body').innerText()).match(KIRLI)?.[0] ?? 'bağlantı'}`);
}
async function al(s, ad, renk, boylar, ek) {
  await otur(s, 500);
  await s.mouse.move(2, 2);
  await temiz(s);
  await kaydet(s, ad, renk, boylar, ek);
  await temiz(s);
}
const personelJeton = (eposta) => oturum(eposta);
const sahip = (yontem, yol, govde) => istek(yontem, yol, govde, { authorization: `Bearer ${v.sahip.jeton}`, 'x-account-id': v.sahip.hesap });
/** Yerel çekimde SMS gönderilmez, sunucu günlüğüne yazılır; giriş kodu oradan okunur. */
async function smsKodu() {
  for (let i = 0; i < 20; i++) {
    const m = [...readFileSync(join(IS, 'api.log'), 'utf8').matchAll(/(?:kodunuz|kod[^0-9\n]{0,40}?)\D{0,6}(\d{6})\b/gi)].at(-1);
    if (m) return m[1];
    await bekle(500);
  }
  throw new Error('SMS kodu günlükte yok');
}
const dugme = (s, ad) => s.getByRole('button', { name: ad }).or(s.getByRole('tab', { name: ad })).or(s.getByRole('menuitem', { name: ad })).first();
const tikla = async (s, ad) => { await dugme(s, ad).click(); await otur(s, 500); };
const metin = async (s, ad) => { await s.getByText(ad, { exact: true }).first().click(); await otur(s, 500); };
/** Başlığı üst çubuğun altına getirir. */
const getir = async (s, yer, ust = 130) => { await (typeof yer === 'string' ? s.getByText(yer, { exact: true }).first() : yer).evaluate((e, u) => { e.scrollIntoView({ block: 'start' }); window.scrollBy(0, -u); }, ust); await bekle(400); };
const sec = async (s, etiket, deger) => { await s.getByRole('combobox', { name: etiket }).first().click(); await s.getByRole('option', { name: deger, exact: true }).click(); await otur(s, 600); };

// ---- Pencere türleri --------------------------------------------------------------
const EKRAN = { en: 1366, boy: 768, kat: 2 };
/** Panelin telefonda okunan hâli: sayfada 699 pikselin altında geniş ekranın yerine geçer. */
const DAR_PANEL = { en: 493, boy: 635, kat: 2 };
const TELEFON = { en: 390, boy: 844, telefon: true, kat: 2 };
async function panel(renk, yol, boy = EKRAN, { darMenu = false } = {}) {
  const s = await pencere({ ...boy, renk, yerel: { 'ik.token': v.sahip.jeton, 'ik.account': v.sahip.hesap, [`panel.yardim-balonu.gizli.${v.sahip.uyelik}`]: '1', ...(darMenu ? { [`panel.menu.dar.${v.sahip.uyelik}`]: '1' } : {}) } });
  await s.goto(yol); await otur(s, 1000);
  // Yardım balonu panelin kendi ayarıyla gizlenir.
  return s;
}
async function pos(renk, yol = '/satis', { boy = EKRAN, kim = 'elif', cihaz = 'kasa', plan = false } = {}) {
  const AD = { elif: 'Elif Koç', zeynep: 'Zeynep Aydın', ece: 'Ece Demir' };
  const s = await pencere({ ...boy, renk, yerel: { 'ik.pos.terminal': v[cihaz], ...(plan ? { 'ik.pos.floorView': 'plan' } : {}) } });
  await s.goto(yol); await otur(s, 1000);
  await s.getByRole('button', { name: new RegExp(`^${AD[kim]}`) }).first().click();
  await bekle(500);
  await s.keyboard.type(v.pin[kim], { delay: 50 });
  await s.getByText('PIN ile giriş').waitFor({ state: 'hidden' });
  await otur(s, 1200);
  // Mesaisi başlamamış kişiye çıkan soru: kullanıcı gibi "Sonra" denir.
  const sonra = s.getByRole('button', { name: 'Sonra', exact: true });
  if (await sonra.count()) { await sonra.first().click(); await otur(s, 500); }
  return s;
}
const masaAc = async (s, ad) => { await s.getByRole('button', { name: new RegExp(`^${ad},`) }).first().click(); await otur(s, 1500); };

// ---- Ekranlar -----------------------------------------------------------------------
const EKRANLAR = {
  async mutfak(renk) {
    const ac = async (boy) => { const s = await pencere({ ...boy, renk, yerel: { 'ik.pos.terminal': v.mutfak, 'ik.kds.gece': renk === 'koyu' ? '1' : '0' } }); await s.goto('/mutfak'); await otur(s, 1500); return s; };
    const s = await ac({ en: 1600, boy: 900, kat: 2 });
    await al(s, 'mutfak', renk, GENIS);
    await al(s, 'sahne-mutfak', renk, SAHNE);
    await s.context().close();
    const d = await ac({ en: 700, boy: 700, kat: 2 }); await getir(d, d.getByText(/^Görünen kartlarda/), 10);
    await al(d, 'mutfak', renk, DAR);
    await d.context().close();
  },
  async numara(renk) {
    const s = await pencere({ en: 1366, boy: 768, kat: 2, renk });
    await s.goto(renk === 'koyu' ? v.panoKoyu : v.pano); await otur(s, 1500);
    await al(s, 'numara-ekrani', renk, GENIS);
    await s.context().close();
  },
  async masalar(renk) {
    const s = await pos(renk);
    await tikla(s, /^Salon/);
    await al(s, 'sahne-kasa', renk, SAHNE);
    await al(s, 'masalar', renk, GENIS);
    await s.context().close();
    // Masaların dükkândaki yeri: "Görünüm" ayarından seçilen salon planı.
    const p = await pos(renk, '/satis', { plan: true });
    await tikla(p, /^Salon/);
    await al(p, 'masalar-plan', renk, GENIS);
    await al(p, 'masalar-kesit', renk, GENIS, { alan: { x: 4, y: 76, width: 1044, height: 470 } });
    await p.context().close();
    const d = await pos(renk, '/satis', { boy: { en: 600, boy: 600, kat: 2 } });
    await tikla(d, /^Salon/);
    await al(d, 'masalar', renk, [['dar', 860]]);
    await d.context().close();
    const t = await pos(renk, '/satis', { boy: { en: 1180, boy: 820, kat: 2 } });
    await tikla(t, /^Salon/);
    await al(t, 'sahne-tablet', renk, SAHNE);
    await t.context().close();
    const c = await pos(renk, '/satis', { boy: TELEFON, kim: 'zeynep', cihaz: 'el' });
    await tikla(c, /^Salon/);
    await al(c, 'tel-masalar', renk, TEL);
    await c.context().close();
  },
  async odeme(renk) {
    const s = await pos(renk);
    await tikla(s, /^Salon/);
    await masaAc(s, 'Masa 3');
    const ust = await kutu(s.getByText('Toplam', { exact: true }).last()), alt = await kutu(s.locator('button', { hasText: /^Ödeme al/ }).last(), 12);
    const x = Math.floor(ust.x - 16), y = Math.floor(ust.y - 10);
    await al(s, 'hesap-odeme', renk, [['754', 754]], { alan: { x, y, width: EKRAN.en - x, height: Math.min(EKRAN.boy, alt.y + alt.height) - y } });
    await s.getByText(/^Ödeme al/).last().click(); await otur(s, 1200);
    await al(s, 'odeme', renk, GENIS);
    await s.context().close();
    const bolmeler = async (w, uzun) => {
      await tikla(w, /^Salon/);
      await masaAc(w, 'Masa 5');
      if (uzun) { await w.getByText(/^Adisyon \d/).first().click(); await otur(w, 800); }
      await w.getByText(/^Ödeme al/).last().click(); await otur(w, 1200);
      if (uzun) { await al(w, 'tel-odeme', renk, TEL); await tikla(w, /^Adisyon ayrıntıları/); }
      await w.getByText('Tavuklu Sezar Salata', { exact: true }).last().click(); await w.getByText('Ev Yapımı Limonata', { exact: true }).last().click(); await otur(w, 800);
    };
    const b = await pos(renk);
    await bolmeler(b); await al(b, 'bol', renk, GENIS); await b.context().close();
    const d = await pos(renk, '/satis', { boy: { en: 960, boy: 720, kat: 2 } });
    await bolmeler(d); await al(d, 'bol', renk, DAR); await d.context().close();
    const c = await pos(renk, '/satis', { boy: TELEFON, cihaz: 'cep' });
    await bolmeler(c, true); await al(c, 'tel-bol', renk, TEL); await c.context().close();
  },
  async bar(renk) {
    for (const [boy, ad, boylar] of [[{ en: 1366, boy: 768 }, 'bar-ekrani', GENIS], [{ en: 700, boy: 700 }, 'bar', [['dar', 780]]]]) {
      const s = await pencere({ ...boy, kat: 2, renk, yerel: { 'ik.pos.terminal': v.mutfak, 'ik.kds.gece': renk === 'koyu' ? '1' : '0' } });
      await s.goto('/mutfak'); await otur(s, 1500);
      await sec(s, 'İstasyon', 'Bar');
      if (ad === 'bar') await getir(s, s.getByText(/^Görünen kartlarda/), 10);
      await al(s, ad, renk, boylar);
      await s.context().close();
    }
  },
  async paket(renk) {
    const ac = async (boy) => { const s = await pos(renk, '/satis/paket', { boy }); await s.getByRole('button', { name: /#29/ }).first().click(); await otur(s, 900); return s; };
    const s = await ac(EKRAN); await al(s, 'paket', renk, GENIS); await s.context().close();
    const d = await ac({ en: 640, boy: 574, kat: 2 }); await getir(d, d.getByText('#29 · Paket', { exact: true }).last(), 54); await al(d, 'paket', renk, DAR); await d.context().close();
  },
  async kurye(renk) {
    const s = await pos(renk, '/m/kurye', { boy: TELEFON, kim: 'zeynep', cihaz: 'el' });
    await al(s, 'tel-kurye', renk, TEL); await s.context().close();
  },
  async qr(renk) {
    // Menünün koyu görünümü işletmenin seçtiği temadır.
    await sahip('POST', `/pos/delivery/${v.sube}/menu`, { ...v.qrAyar, theme: renk === 'koyu' ? 'DARK' : 'LIGHT' });
    const s = await pencere({ ...TELEFON, renk });
    await s.goto(`/menu#${v.qr}`); await otur(s, 1200);
    await al(s, 'sahne-qr-telefon', renk, TEL);
    for (const u of ['Çay', 'Türk Kahvesi', 'Espresso']) { await s.getByRole('button', { name: `${u} · Sepete ekle` }).click(); await bekle(400); }
    await otur(s, 900); await s.evaluate(() => window.scrollTo(0, 0)); await bekle(400);
    await al(s, 'tel-qr', renk, TEL);
    await s.context().close();
  },
  async uye(renk) {
    const s = await pencere({ ...TELEFON, renk, yerel: uyeOturumu });
    await s.goto(`/uye#${v.uye}`); await otur(s, 1000);
    // Giriş bir kez yapılır; program aynı numaraya art arda kod göndermez.
    if (await s.getByLabel('Cep telefonu').count()) {
      await s.getByLabel('Cep telefonu').fill('5000000100'); await tikla(s, 'Kod gönder');
      await s.getByLabel('SMS kodu').fill(await smsKodu()); await tikla(s, 'Giriş yap');
      await otur(s, 1500);
      uyeOturumu = Object.fromEntries(Object.entries(await s.evaluate(() => ({ ...localStorage }))).filter(([k]) => k.startsWith('uye-')));
    }
    await al(s, 'tel-uye', renk, TEL); await s.context().close();
  },
  async personel(renk) {
    const p = await personelJeton('zeynep.aydin@kiyikahve.test');
    const ac = async (yol, boy = TELEFON) => { const s = await pencere({ ...boy, renk, yerel: { 'ik.token': p.jeton, 'ik.account': p.hesap } }); await s.goto(yol); await otur(s, 1200); return s; };
    const s = await ac('/m'); await al(s, 'tel-personel', renk, TEL); await s.context().close();
    const t = await ac('/m/vardiya'); await al(t, 'tel-vardiyam', renk, TEL); await al(t, 'sahne-vardiya-telefon', renk, TEL); await t.context().close();
    const u = await ac('/m/vardiya', { en: 500, boy: 538, kat: 2 }); await al(u, 'vardiya', renk, [[renk === 'koyu' ? 'dar' : 'telefon', 1000]]); await u.context().close();
  },
  async bugun(renk) {
    const s = await panel(renk, '/panel');
    await al(s, 'sahne-ana-sayfa', renk, SAHNE);
    await getir(s, 'Bugün', 150); await al(s, 'bugun', renk, GENIS); await s.context().close();
    const t = await panel(renk, '/panel', TELEFON);
    await getir(t, 'Bugün', 68); await al(t, 'tel-panel-bugun', renk, TEL); await t.context().close();
  },
  async asistan(renk) {
    const ac = async (boy) => {
      const s = await panel(renk, '/panel/yapay-zeka', boy);
      await tikla(s, 'Bugün en çok hangi ürünler satıldı?');
      await s.getByText(/^Dayanak/).waitFor(); await otur(s, 1200);
      await getir(s, s.getByRole('heading', { name: 'Asistan' }).last(), boy === EKRAN ? 110 : 82);
      return s;
    };
    const s = await ac(EKRAN); await al(s, 'asistan', renk, GENIS); await al(s, 'sahne-asistan', renk, SAHNE); await s.context().close();
    const d = await ac({ en: 560, boy: 467, kat: 2 }); await al(d, 'asistan', renk, DAR); await d.context().close();
  },
  async finans(renk) {
    const s = await panel(renk, '/panel/finans/raporlar'); await getir(s, 'Günlük özet', 130); await al(s, 'finans', renk, GENIS); await s.context().close();
    const d = await panel(renk, '/panel/finans/raporlar', { en: 640, boy: 507, kat: 2 }); await getir(d, 'Cari durum', 90); await al(d, 'finans', renk, DAR); await d.context().close();
  },
  async musteri(renk) {
    for (const [boy, b] of [[EKRAN, GENIS], [{ en: 640, boy: 507, kat: 2 }, DAR]]) {
      const s = await panel(renk, '/panel/sadakat/uyeler', boy);
      if (b === GENIS) { await s.locator('tr', { hasText: 'Aslı Güneş' }).getByText('Aç', { exact: true }).click(); await otur(s, 1200); } else await getir(s, 'Üyeler', 90).catch(() => undefined);
      await al(s, 'musteri', renk, b); await s.context().close();
    }
  },
  async puantaj(renk) {
    for (const [boy, b] of [[EKRAN, GENIS], [{ en: 640, boy: 507, kat: 2 }, DAR]]) {
      const s = await panel(renk, '/panel/puantaj', boy);
      await tikla(s, /Önceki ay/); await sec(s, 'Şube', 'Alsancak');
      await getir(s, s.getByLabel('Kişi ara'), b === GENIS ? 90 : 90);
      await al(s, 'puantaj', renk, b); await s.context().close();
    }
  },
  async recete(renk) {
    const ac = async (boy) => {
      const s = await panel(renk, '/panel/stok/receteler', boy);
      await s.getByLabel('Ara', { exact: true }).last().fill('köfte'); await bekle(900); await otur(s, 500);
      await s.locator('main tr', { hasText: 'Izgara Köfte' }).locator('td').first().click(); await s.getByRole('dialog').waitFor(); await otur(s, 1200);
      await s.getByRole('dialog').getByText('Ana malzemeler', { exact: true }).evaluate((e) => e.scrollIntoView({ block: 'start' })); await bekle(400);
      return s;
    };
    // Malzemelerle kayıtlı maliyet aynı ekranda görünsün diye yüksek pencere, formun sonuna inilir.
    const s = await ac({ en: 1366, boy: 966, kat: 2 });
    await s.getByRole('dialog').getByText(/^Kayıtlı maliyet/).evaluate((e) => e.scrollIntoView({ block: 'end' })); await bekle(400);
    await al(s, 'recete', renk, GENIS); await al(s, 'recete-genis', renk, GENIS);
    await al(s, 'recete-kesit', renk, [['1000', 1000], ['1800', 1800]], { alan: await kutu(s.getByRole('dialog')) });
    await s.context().close();
    const d = await ac({ en: 640, boy: 507, kat: 2 }); await al(d, 'recete', renk, DAR); await d.context().close();
  },
  async 'satis-rapor'(renk) {
    const ac = async (boy) => { const s = await panel(renk, '/panel/satislar', boy); await tikla(s, 'Saatler ve yoğunluk'); await otur(s, 1200); await getir(s, dugme(s, 'Saatler ve yoğunluk'), 72); return s; };
    const s = await ac(EKRAN); await al(s, 'satis-rapor', renk, GENIS); await s.context().close();
    const d = await ac({ en: 640, boy: 507, kat: 2 }); await al(d, renk === 'koyu' ? 'satis-rapor' : 'satis', renk, DAR); await d.context().close();
  },
  async stok(renk) {
    const s = await panel(renk, '/panel/stok/genel'); await getir(s, 'Stok değeri', 150); await al(s, 'stok', renk, GENIS); await s.context().close();
    const t = await panel(renk, '/panel/stok/genel', { en: 493, boy: 635, kat: 2 }); await getir(t, 'Kritik seviyedeki ürünler', 86); await al(t, 'stok', renk, [[renk === 'koyu' ? 'dar' : 'telefon', 986]]);
    // Azalan malzemeler kutusu, satın alma sayfasında.
    await al(t, 'stok-siparis', renk, [['922', 922]], { alan: await kutu(t.getByText('Kritik seviyedeki ürünler', { exact: true }).locator('xpath=ancestor::*[contains(@class,"MuiPaper")][1]')) }); await t.context().close();
    const o = await panel(renk, '/panel/stok/satin-alma'); await tikla(o, 'Sipariş önerisi'); await sec(o, 'Depo', 'Alsancak · Ana Depo (satış deposu)'); await otur(o, 1200); await getir(o, dugme(o, 'Sipariş önerisi'), 90);
    await al(o, 'siparis-onerisi', renk, GENIS); await o.context().close();
  },
  async sayimtablet(renk) {
    const s = await panel(renk, `/panel/stok/sayim/${v.sayim}`, { en: 1180, boy: 820, kat: 2 }, { darMenu: true });
    await getir(s, s.locator('main table').first(), 200);
    await al(s, 'sahne-stok-sayimi', renk, SAHNE); await s.context().close();
  },
  async sube(renk) {
    for (const [boy, b] of [[EKRAN, GENIS], [{ en: 640, boy: 507, kat: 2 }, DAR]]) {
      const s = await panel(renk, '/panel', boy); await getir(s, s.locator('main').getByText('Şubeler', { exact: true }).last(), b === GENIS ? 90 : 76); await al(s, 'sube', renk, b); await s.context().close();
    }
  },
  async vardiya(renk) {
    const s = await panel(renk, '/panel/vardiya', EKRAN, { darMenu: true }); await s.getByLabel('Müsaitliği göster').click(); await otur(s, 900); await getir(s, s.locator('main table').first(), 72); await al(s, 'vardiya', renk, GENIS); await s.context().close();
  },
  async yetki(renk) {
    const ac = async (boy, ust) => { const s = await panel(renk, '/panel/roller', boy); await tikla(s, 'Karşılaştır'); await getir(s, s.locator('main table').first(), ust); return s; };
    const s = await ac(EKRAN, 122);
    await al(s, 'yetki', renk, GENIS);
    await al(s, 'yetki-kesit', renk, GENIS, { alan: await gorunen(s, s.locator('main table').first(), 0.408) });
    await s.context().close();
    const d = await ac({ en: 640, boy: 507, kat: 2 }, 72); await al(d, 'yetki', renk, DAR); await d.context().close();
  },
  async menu(renk) {
    const s = await panel(renk, '/panel/satis-ekrani/katalog', EKRAN, { darMenu: true }); await getir(s, 'Ürünler', 100).catch(() => undefined);
    const tablo = s.locator('main table').first();
    await getir(s, tablo, 64);
    await al(s, 'menu', renk, GENIS);
    await al(s, 'menu-kahve', renk, [['992', 992]], { alan: await gorunen(s, tablo, 0.513, s.locator('main table').first().getByRole('columnheader', { name: 'Satışta' })) });
    await s.context().close();
    const d = await panel(renk, '/panel/satis-ekrani/katalog', { en: 900, boy: 713, kat: 2 }, { darMenu: true }); await getir(d, d.getByText('Çay', { exact: true }).last(), 150); await al(d, 'panel-menu', renk, DAR); await d.context().close();
  },
  async tukenenler(renk) {
    const s = await panel(renk, '/panel/satis-ekrani/tukenenler', { en: 1180, boy: 820, kat: 2 }, { darMenu: true });
    await al(s, 'tukenenler', renk, GENIS); await s.context().close();
    const k = await panel(renk, '/panel/satis-ekrani/tukenenler', { en: 560, boy: 900, kat: 2 });
    await k.getByLabel('Yalnız satışa kapalılar').click(); await otur(k, 800);
    const urun = await kutu(k.getByText('Çoban Salata', { exact: true }).last().locator('xpath=ancestor::*[contains(@class,"MuiPaper") or contains(@class,"MuiCard")][1]'), 6);
    await al(k, 'tukendi', renk, [['780', 780]], { alan: urun }); await k.context().close();
  },
  async gorevler(renk) {
    const s = await panel(renk, '/panel/gorevler'); await getir(s, 'Açılış kontrolü', 118); await al(s, 'gorevler', renk, GENIS); await s.context().close();
    const d = await panel(renk, '/panel/gorevler', DAR_PANEL); await getir(d, 'Açılış kontrolü', 86); await al(d, 'gorevler', renk, [['dar', 986]]); await d.context().close();
  },
  async sikayetler(renk) {
    const s = await panel(renk, '/panel/satis-ekrani/sikayetler'); await getir(s, dugme(s, 'Yanıt şablonları'), 68); await al(s, 'sikayetler', renk, GENIS); await s.context().close();
    const d = await panel(renk, '/panel/satis-ekrani/sikayetler', DAR_PANEL); await getir(d, dugme(d, 'Yanıt şablonları'), 78); await al(d, 'sikayetler', renk, [['dar', 986]]); await d.context().close();
  },
  /** Akşam bütün masalar kapandıktan sonra: kör sayım, sonra günün kapanışı. Her çekim aynı akşama dönülerek yapılır. */
  async gunsonu(renk) {
    for (const [boy, cihaz, uzun] of [[EKRAN, 'kasa'], [TELEFON, 'cep', true]]) {
      await don('gun');
      const s = await pos(renk, '/satis', { boy, cihaz });
      await tikla(s, 'Diğer işlemler'); await tikla(s, /^Gün sonu ve raporlar/); await otur(s, 1000);
      const p = s.getByRole('dialog');
      for (const [deger, adet] of v.sayimKupur) await p.getByRole('textbox', { name: new RegExp(`^₺${deger}(,00)? × adet`) }).fill(String(adet));
      await p.getByRole('textbox', { name: /^Kart/ }).fill(v.sayimKart);
      await p.getByRole('textbox', { name: /^Kasada bırakılan/ }).fill('2000');
      await p.getByRole('textbox', { name: /^Fark varsa gerekçesi/ }).fill('Bozuk para üstünde 20 lira fazla verilmiş');
      await p.getByText('2 · Kör sayım').evaluate((e) => e.scrollIntoView({ block: 'start' })); await bekle(400);
      await al(s, uzun ? 'tel-gun-sonu-sayim' : 'sayim', renk, uzun ? TEL : GENIS);
      if (!uzun) await al(s, 'sahne-gun-sonu', renk, SAHNE);
      await tikla(s, 'Sayımı kaydet ve Z al'); await bekle(1500); await tikla(s, 'Günü kapat');
      await s.getByText('Kasa sayımı').waitFor(); await otur(s, 500);
      if (uzun) {
        await al(s, 'tel-gun-sonu-kapanis', renk, TEL);
        await al(s, 'kapanis-kesit', renk, [['dar', 600]], { alan: { x: 50, y: 108, width: 300, height: 472 } });
      }
      else {
        await al(s, 'kapanis', renk, GENIS);
        await al(s, 'kapanis-kesit', renk, [['1000', 1000], ['1772', 1772]], { alan: { x: 240, y: 104, width: 886, height: 354 } });
      }
      await s.context().close();
    }
    await don('oglen');
  },
  /** Masa 4'e ve B 6'ya sipariş yazılır: masalar listesi değiştiği için günün son ekranıdır. */
  async satis(renk) {
    const yaz = async (s, ad, uzun) => {
      await tikla(s, uzun ? /^Bahçe/ : /^Salon/);
      const bos = s.getByRole('button', { name: new RegExp(`^${ad}, Boş`) });
      if (!(await bos.count())) { await masaAc(s, ad); return; }
      await bos.click(); await s.getByRole('dialog').getByText('2', { exact: true }).click(); await tikla(s, 'Masayı aç'); await otur(s, 1000);
      const urun = (u) => s.getByRole('button', { name: new RegExp(`^${u}, ₺`) }).first();
      const bolum = async (b) => { await dugme(s, b).click(); await otur(s, 500); };
      await bolum('Soğuk İçecekler');
      for (let i = 0; i < 2; i++) { await urun('Ayran').click(); await bekle(700); }
      await bolum('Ana Yemek');
      for (let i = 0; i < 2; i++) { await urun('Mercimek Çorbası').click(); await bekle(700); }
      await urun('Izgara Köfte').click(); await s.getByRole('dialog').getByText('İyi pişmiş').click(); await s.getByRole('dialog').getByText('Acısız').click(); await s.getByRole('dialog').getByRole('button', { name: /^Ekle/ }).click();
      await otur(s, 1000);
    };
    const s = await pos(renk); await yaz(s, 'Masa 4'); await tikla(s, 'Ana Yemek'); await al(s, 'satis', renk, GENIS); await al(s, 'sahne-satis', renk, SAHNE); await s.context().close();
    const t = await pos(renk, '/satis', { boy: TELEFON, kim: 'zeynep', cihaz: 'el' }); await yaz(t, 'B 6', true); await dugme(t, 'Ana Yemek').click(); await otur(t, 600);
    await al(t, 'tel-satis', renk, TEL); await al(t, renk === 'koyu' ? 'satis' : 'satis-ekrani', renk, [['dar', 780]]); // koyuda ad sayfadaki ekranın adıdır
    await t.getByText(/^Adisyon \d/).first().click(); await otur(t, 800); await al(t, 'tel-adisyon', renk, TEL);
    await t.context().close();
  },
};
/** Tablonun ekranda görünen parçasından, verilen en-boy oranında kesit. */
async function gorunen(s, yer, oran, son) {
  const k = await yer.boundingBox(), { width: en, height: boy } = s.viewportSize();
  if (son) { const b = await son.boundingBox(); k.width = b.x + b.width - k.x; }
  const x = Math.max(0, Math.floor(k.x)), y = Math.max(0, Math.floor(k.y)), width = Math.floor(Math.min(k.width, en - x));
  return { x, y, width, height: Math.floor(Math.min(boy - y, width * oran)) };
}

let uyeOturumu = {};
/** Bellek darlığında sayfası düşen tarayıcı sonsuza kadar bekletmesin; süre dolunca ekran baştan çekilir. */
function suresinde(is, sn = 240) {
  let t;
  is.catch(() => undefined);
  return Promise.race([is, new Promise((_, red) => { t = setTimeout(() => red(new Error(`${sn} saniyede bitmedi`)), sn * 1000); })]).finally(() => clearTimeout(t));
}

export async function cek(adlar = []) {
  oku();
  const liste = adlar.length ? adlar : Object.keys(EKRANLAR);
  const kalan = [];
  for (const ad of liste) for (const renk of ['acik', 'koyu']) {
    let hata;
    for (let i = 0; i < Number(process.env.CEKIM_DENEME ?? 3); i++) {
      await anaDon(v.an);
      console.log(`[ekran] ${ad} ${renk}`);
      try { await suresinde(EKRANLAR[ad](renk)); hata = undefined; break; } catch (e) { hata = e; console.log('  yeniden denenecek:', e.message.split('\n').slice(0, 3).join(' ')); await hataGoruntusu(join(IS, `hata-${ad}-${renk}.png`)); await kapat(); }
    }
    if (hata) kalan.push(`${ad} ${renk}`);
  }
  await kapat();
  if (kalan.length) throw new Error(`Çekilemeyen: ${kalan.join(', ')}`);
}
