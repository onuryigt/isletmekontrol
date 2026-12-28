/**
 * Örnek işletmenin üstüne çekim günü: kasada açık masalar, mutfak kuyruğu, paketler, QR menü.
 *
 * Hepsi programın kendi uçlarından geçer; tutarları, süreleri ve durumları program hesaplar.
 * Masaların beklemiş görünmesi için araya sunucu saati ileri alınır.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { istek, oturum, terminal, yeniNo } from './istemci.mjs';
import { apiModul, BURASI, IS, ilerlet, simdi } from './ortam.mjs';

export const VERI = join(IS, 'veri.json');
const FOTO = join(BURASI, '../urun-foto');
const PIN = '274951';
/** Ürün adı → sitedeki lisanslı ürün fotoğrafı (foto-kaynak.json). */
const FOTOLAR = {
  'Türk Kahvesi': 'turk-kahvesi', Latte: 'latte', Cappuccino: 'cappuccino', 'Filtre Kahve': 'filtre-kahve', Americano: 'americano', Çay: 'cay',
  'Buzlu Latte': 'buzlu-latte', 'Ev Yapımı Limonata': 'ev-yapimi-limonata', 'Taze Portakal Suyu': 'taze-sikilmis-portakal-suyu', 'Serpme Kahvaltı (2 kişilik)': 'serpme-kahvalti',
  Menemen: 'menemen', 'Tavuklu Sezar Salata': 'sezar-salata', 'Izgara Köfte': 'izgara-kofte', Cheesecake: 'cheesecake', Brownie: 'brownie', Kruvasan: 'kruvasan',
  Espresso: 'espresso', 'Flat White': 'flat-white', 'Sıcak Çikolata': 'sicak-cikolata', 'Cold Brew': 'cold-brew', Ayran: 'ayran', Kola: 'kola', Su: 'su',
  'Kaşarlı Tost': 'kasarli-tost', Simit: 'simit', 'Kaşarlı Omlet': 'kasarli-omlet', 'Mercimek Çorbası': 'mercimek-corbasi', 'Klasik Burger': 'klasik-burger',
  'Pizza Margarita': 'pizza-margarita', 'Çoban Salata': 'coban-salata', Tiramisu: 'tiramisu', Sütlaç: 'sutlac',
};
/** Menüye eklenen ürünler: [ad, bölüm, kuruş]. */
const EK_URUN = [
  ['Espresso', 'Sıcak İçecekler', 9500], ['Flat White', 'Sıcak İçecekler', 14000], ['Sıcak Çikolata', 'Sıcak İçecekler', 14500],
  ['Cold Brew', 'Soğuk İçecekler', 15000], ['Ayran', 'Soğuk İçecekler', 5000], ['Kola', 'Soğuk İçecekler', 8000], ['Su', 'Soğuk İçecekler', 2500],
  ['Kaşarlı Tost', 'Kahvaltı', 18000], ['Kaşarlı Omlet', 'Kahvaltı', 21000], ['Simit', 'Fırın', 3000],
  ['Mercimek Çorbası', 'Ana Yemek', 14000], ['Klasik Burger', 'Ana Yemek', 39000], ['Pizza Margarita', 'Ana Yemek', 36000], ['Çoban Salata', 'Ana Yemek', 19000],
  ['Tiramisu', 'Tatlı', 22000], ['Sütlaç', 'Tatlı', 15000],
];

export async function doldur() {
  const sahip = await oturum('demo@kiyikahve.test');
  const isletme = (await sahip('GET', '/businesses'))[0];
  const subeler = await sahip('GET', '/branches');
  const sube = subeler.find((s) => s.name === 'Alsancak');
  const isl = isletme.id;

  // ---- Abonelik: deneme süresi yerine abone işletme; birikmiş bildirimler okunmuş ----
  if ((await sahip('GET', '/billing')).account.status === 'TRIAL') {
    await sahip('PUT', '/billing/profile', { partyType: 'CORPORATE', name: 'Kıyı Kahve Gıda Ltd. Şti.', taxId: '1234567890', taxOffice: 'Konak', address: 'Kıbrıs Şehitleri Caddesi 41, Alsancak', city: 'İzmir', email: 'demo@kiyikahve.test' });
    const moduller = (await sahip('GET', '/billing/plans')).modules.filter((m) => m.open).map((m) => m.key);
    await sahip('POST', '/billing/checkout', { branches: subeler.length, period: 'YEARLY', modules: moduller });
  }
  await sahip('POST', '/notifications/read-all');

  // ---- Servis ücreti yok: lokanta ve kafede alınması yasak (30.01.2026 yönetmeliği), örnek işletmede açık gelir ----
  const { policy } = await sahip('GET', `/pos/ops?businessId=${isl}`);
  await sahip('PUT', '/pos/ops/policy', { businessId: isl, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: policy.serviceChargeOrderTypes, allowedDiscountRates: policy.allowedDiscountRates, onlyDefinedDiscounts: policy.onlyDefinedDiscounts });

  // ---- Menü: ek ürünler ve gerçek fotoğraflar ---------------------------------
  let menu = await sahip('GET', `/pos/menu?businessId=${isl}`);
  for (const [ad, bolum, fiyat] of EK_URUN) {
    if (menu.items.some((u) => u.name === ad)) continue;
    await sahip('POST', '/pos/menu/items', { businessId: isl, name: ad, price: fiyat, taxRateBp: 1000, menuCategoryId: menu.categories.find((k) => k.name === bolum).id });
  }
  menu = await sahip('GET', `/pos/menu?businessId=${isl}`);
  for (const u of menu.items) {
    const dosya = join(FOTO, `${FOTOLAR[u.name]}.webp`);
    if (existsSync(dosya)) {
      const form = new FormData();
      form.append('file', new Blob([readFileSync(dosya)], { type: 'image/webp' }), 'urun.webp');
      await sahip('POST', `/pos/menu/items/${u.id}/image`, form);
    } else if (u.imageUrl) await sahip('DELETE', `/pos/menu/items/${u.id}/image`);
  }

  // ---- Kasa, garson telefonu, mutfak ve bar ekranı ------------------------------
  const kisiler = (await sahip('GET', `/pos/staff?branchId=${sube.id}`));
  const liste = kisiler.staff ?? kisiler.items ?? kisiler;
  const kisi = (ad) => (liste.find((k) => (k.fullName ?? k.name) === ad) ?? (() => { throw new Error(`Kişi yok: ${ad}`); })()).membershipId;
  const [ece, zeynep, elif, can] = ['Ece Demir', 'Zeynep Aydın', 'Elif Koç', 'Can Şahin'].map(kisi);
  for (const [i, m] of [ece, zeynep, elif, can].entries()) await sahip('PUT', `/pos/staff/${m}/pin`, { pin: String(Number(PIN) + i * 1307) });
  const pin = (m) => String(Number(PIN) + [ece, zeynep, elif, can].indexOf(m) * 1307);
  const eski = await sahip('GET', `/pos/terminals?branchId=${sube.id}`);
  const profiller = Object.fromEntries(eski.map((t) => [t.profileName, t.profileId]));
  profiller['Mutfak ekranı'] = (await sahip('GET', `/pos/settings?businessId=${isl}`)).profiles.find((p) => p.role === 'KDS').id;
  for (const t of eski) await sahip('DELETE', `/pos/terminals/${t.id}`);
  const esle = async (ad, profil) => {
    const r = await sahip('POST', '/pos/terminals/pair-here', { branchId: sube.id, name: ad });
    await sahip('PATCH', `/pos/terminals/${r.terminal.id}`, { profileId: profiller[profil] });
    return terminal(r.deviceToken);
  };
  const kasa = await esle('Ana kasa', 'Kasa');
  const el = await esle('Salon telefonu', 'Salon el terminali');
  const cep = await esle('Kasa telefonu', 'Kasa');
  const mutfak = await esle('Mutfak', 'Mutfak ekranı');
  const giris = async (t, m) => (await t(null, 'POST', '/pos/session', { membershipId: m, pin: pin(m) })).sessionToken;
  const Z = await giris(el, zeynep);
  const C = await giris(el, can);
  const E = await giris(kasa, elif);
  const K = E;

  const tm = await kasa(E, 'GET', '/pos/menu/terminal');
  const urun = (ad) => tm.items.find((u) => u.name === ad) ?? (() => { throw new Error(`Ürün yok: ${ad}`); })();
  const secenek = (u, istenen = []) => tm.optionGroups.filter((g) => (u.groupIds ?? []).includes(g.id)).flatMap((g) => {
    const s = g.options.filter((o) => istenen.includes(o.name));
    return (s.length ? s : g.minSelect > 0 ? g.options.filter((o) => o.isDefault) : []).map((o) => ({ optionId: o.id }));
  });
  const komut = async (t, s, a, type, ek = {}) => (await t(s, 'POST', `/pos/tickets/${a.id}/commands`, { clientOpId: yeniNo(), version: a.version, type, ...ek })).ticket;
  const taze = async (t, s, id) => { const r = await t(s, 'GET', `/pos/tickets/${id}`); return r.ticket ?? r; };
  /** [ad, adet, not, seçenekler] satırlarıyla adisyon açar, mutfağa gönderir, bırakır. */
  const ac = async (s, govde, satirlar, { gonder = true, birak = true, t = el } = {}) => {
    let a = (await t(s, 'POST', '/pos/tickets', { clientOpId: yeniNo(), ...govde })).ticket;
    for (const [ad, adet = 1, not, sec] of satirlar) a = await komut(t, s, a, 'ADD_ITEM', { menuItemId: urun(ad).id, quantity: adet, options: secenek(urun(ad), sec), ...(not ? { note: not } : {}) });
    if (gonder) a = await komut(t, s, a, 'SEND');
    if (birak) await t(s, 'POST', `/pos/tickets/${a.id}/unlock`);
    return a;
  };
  const kat = await kasa(E, 'GET', '/pos/floor');
  const masalar = kat.tables ?? kat.areas.flatMap((x) => x.tables);
  const masa = (ad) => (masalar.find((m) => m.name === ad) ?? (() => { throw new Error(`Masa yok: ${ad} (${masalar.map((m) => m.name)})`); })()).id;
  const mutfakta = async (adisyon, durum) => {
    const d = { orders: [...(await mutfak(null, 'GET', '/pos/kds/state')).orders, ...(durum === 'SERVED' ? (await mutfak(null, 'GET', '/pos/kds/state?view=done')).orders : [])] };
    for (const k of d.orders.filter((o) => o.ticketId === adisyon || o.ticketNumber === adisyon).flatMap((o) => o.items)) {
      const s = typeof durum === 'function' ? durum(k.name) : durum;
      if (s && s !== k.status) await mutfak(null, 'POST', `/pos/kds/items/${k.id}/status`, { status: s, version: k.version });
    }
  };
  const yontemler = (await sahip('GET', `/pos/payment-methods?businessId=${isl}`)).methods;
  const ode = async (id, tur, kesir = 1) => {
    await mutfakta(id, 'SERVED');
    await kasa(K, 'POST', `/pos/tickets/${id}/lock`);
    let a = await taze(kasa, K, id);
    const y = yontemler.find((m) => m.kind === tur);
    const dis = tur !== 'CASH' && tm.paymentMethods.find((m) => m.id === y.id)?.terminalAvailable === false;
    const tutar = kesir === 1 ? a.remaining : Math.round((a.remaining * kesir) / 100) * 100;
    a = await komut(kasa, K, a, 'PAY', { paymentMethodId: y.id, mode: kesir === 1 ? 'FULL' : 'AMOUNT', ...(dis ? { amount: tutar, externalCardConfirmed: true } : kesir === 1 ? {} : { amount: tutar }), ...(tur === 'CASH' ? { tendered: tutar } : {}) });
    if (kesir === 1 && a.status === 'OPEN') a = await komut(kasa, K, a, 'CLOSE');
    await kasa(K, 'POST', `/pos/tickets/${id}/unlock`).catch(() => undefined);
    return a;
  };

  // Örnek kurulumun sabah açtığı adisyonlarda yemek çıkmış, misafir oturuyor.
  const acik = await kasa(E, 'GET', '/pos/tickets');
  for (const a of acik.items ?? acik.tickets ?? acik) if (a.channel !== 'DELIVERY') await mutfakta(a.id, 'SERVED');

  // ---- Sabahın görevleri: ekip işini yapmış, kapanış ve öğleden sonra bekliyor -----
  const eposta = (ad) => `${ad.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/i̇/g, 'i').replace(' ', '.')}@kiyikahve.test`;
  const oturumlar = new Map();
  const ben = async (ad) => { if (!oturumlar.has(ad)) oturumlar.set(ad, await oturum(eposta(ad))); return oturumlar.get(ad); };
  const EKIP = { Alsancak: 'Can Şahin', Bornova: 'Ayşe Arslan', Karşıyaka: 'Berk Kılıç' };
  const geceyarisi = simdi().setUTCHours(21, 0, 0, 0) - 864e5;
  for (const g of await sahip('GET', '/tasks')) {
    if (g.status !== 'OPEN' || g.photoRequired) continue;
    const zaman = g.dueAt && Date.parse(g.dueAt);
    const acilis = g.title === 'Açılış kontrolü';
    if (!acilis && !(zaman && zaman < simdi().getTime())) continue;
    if (g.branchName === 'Karşıyaka' && zaman > geceyarisi && g.title.startsWith('Lavabo')) continue; // bir iş gecikmiş kalır
    const o = await ben(g.assigneeName ?? EKIP[g.branchName]);
    // Fotoğraf isteyen madde açık kalır; liste yarım görünür, uydurma fotoğraf eklenmez.
    if (g.checklist.some((c) => c.photoRequired)) { for (const [i, c] of g.checklist.entries()) if (!c.photoRequired) await o('POST', `/tasks/${g.id}/checklist/${i}`, { done: true }); continue; }
    for (const i of g.checklist.keys()) await o('POST', `/tasks/${g.id}/checklist/${i}`, { done: true });
    await o('POST', `/tasks/${g.id}/complete`, { done: true });
  }

  // ---- Paketler: bekleyen yola çıkmış, yoldaki teslim edilmiş ------------------------
  const teslimat = await kasa(E, 'GET', '/pos/terminal/delivery');
  const kuryeV = (teslimat.shifts ?? teslimat.couriers ?? []).find((v) => v.id && !v.closedAt);
  const paketler = (await kasa(E, 'GET', '/pos/terminal/delivery')).orders;
  const paket = async (id, ...adimlar) => { for (const [action, ek] of adimlar) await kasa(E, 'POST', `/pos/terminal/delivery/orders/${id}`, { action, ...ek }); };
  for (const p of paketler) {
    const durum = p.status;
    if (durum === 'CANCELLED' || durum === 'REJECTED' || durum === 'DELIVERED') continue;
    if (durum === 'HANDOVER' || durum === 'ARRIVED') await paket(p.id, ['deliver']);
    else if (p.orderType === 'TAKEAWAY') await paket(p.id, ['deliver']);
    else await paket(p.id, ...(durum === 'PENDING' ? [['approve', { minutes: 30 }]] : []), ['prepared'], ['call', { shiftId: kuryeV.id }], ['handover']);
    await mutfakta(p.number, 'SERVED');
  }

  // ---- Öğle servisi -------------------------------------------------------------
  const kapanan = [
    [[['Kaşarlı Tost', 2], ['Çay', 2]], 'CARD'], [[['Klasik Burger', 2], ['Kola', 2]], 'CARD'], [[['Latte'], ['Cheesecake']], 'CASH'],
    [[['Pizza Margarita'], ['Ayran', 2]], 'CARD'], [[['Izgara Köfte', 2], ['Ayran', 2], ['Sütlaç']], 'CASH'], [[['Mercimek Çorbası', 2], ['Su', 2]], 'CASH'],
  ];
  for (const [satir, tur] of kapanan) await ode((await ac(Z, { tableId: masa('Masa 6'), guestCount: 2 }, satir)).id, tur);

  const m2 = await ac(Z, { tableId: masa('Masa 2'), guestCount: 2 }, [['Mercimek Çorbası', 2], ['Pizza Margarita'], ['Ayran', 2]]);
  await mutfakta(m2.id, (u) => (u.startsWith('Pizza') ? 'PREPARING' : 'SERVED'));
  await ilerlet(9);
  const b2 = await ac(C, { tableId: masa('B 2'), guestCount: 4 }, [['Klasik Burger', 2, 'Soğansız'], ['Izgara Köfte', 2, '', ['İyi pişmiş']], ['Kola', 3], ['Ayran']]);
  await mutfakta(b2.id, (u) => (/Burger|Köfte/.test(u) ? 'PREPARING' : 'SERVED'));
  await ilerlet(5);
  const m5 = await ac(Z, { tableId: masa('Masa 5'), guestCount: 3 }, [['Tavuklu Sezar Salata', 1, 'Sos ayrı'], ['Fettuccine Alfredo', 2], ['Ev Yapımı Limonata', 3]]);
  await mutfakta(m5.id, (u) => (/Salata/.test(u) ? 'PREPARING' : /Limonata/.test(u) ? 'SERVED' : null));
  await ilerlet(4);
  const b5 = await ac(C, { tableId: masa('B 5'), guestCount: 2 }, [['Flat White', 2], ['Tiramisu'], ['Sütlaç']]);
  await mutfakta(b5.id, (u) => (/Flat/.test(u) ? 'PREPARING' : null));
  await ilerlet(3);
  await ac(Z, { tableId: masa('Masa 7'), guestCount: 2 }, [['Türk Kahvesi', 2, 'Şekersiz'], ['Brownie']]);
  await sahip('PUT', '/pos/branch-stock-outs', { branchId: sube.id, menuItemId: urun('Çoban Salata').id, out: true });

  // ---- Yeni paketler, tezgâh siparişleri, numara ekranı -------------------------------
  const musteriler = await sahip('POST', `/pos/delivery/${sube.id}/customers`, { query: '' });
  const siparis = async (i, tur, yontem, satir, not) => {
    const m = musteriler[i % musteriler.length];
    return kasa(E, 'POST', '/pos/terminal/delivery/orders', {
      clientOpId: yeniNo(), orderType: tur, paymentChannel: yontem, customerId: m.id, ...(tur === 'DELIVERY' ? { addressId: m.addresses[0].id } : {}), ...(not ? { note: not } : {}),
      items: satir.map(([ad, n]) => ({ menuItemId: urun(ad).id, quantity: n })),
    });
  };
  const hazir = await siparis(0, 'DELIVERY', 'CARD', [['Klasik Burger', 2], ['Kola', 2]]);
  await paket(hazir.id, ['approve', { minutes: 30 }], ['prepared']);
  await mutfakta(hazir.ticketId, 'READY');
  await paket((await siparis(3, 'DELIVERY', 'CASH', [['Pizza Margarita', 1], ['Tiramisu', 1]], 'Zile basmayın, bebek uyuyor.')).id, ['approve', { minutes: 30 }]);
  await siparis(4, 'DELIVERY', 'CARD', [['Izgara Köfte', 2], ['Ayran', 2]]);
  await sahip('POST', '/pos/printers', { branchId: sube.id, name: 'Mutfak ekranı', kind: 'KDS' });
  const pano = await sahip('POST', '/pos/order-boards', { branchId: sube.id, name: 'Tezgâh', theme: 'LIGHT', channels: ['TAKEAWAY', 'QUICK'], readyMinutes: 30, showLogo: true });
  const panoKoyu = await sahip('POST', '/pos/order-boards', { branchId: sube.id, name: 'Tezgâh', theme: 'DARK', channels: ['TAKEAWAY', 'QUICK'], readyMinutes: 30, showLogo: true });
  const tezgah = [
    ['Ada', [['Latte', 2]], 'READY'], ['Kerem', [['Filtre Kahve'], ['Kruvasan']], 'READY'], ['Melis', [['Cold Brew']], 'READY'],
    ['Kaan', [['Kaşarlı Tost', 2], ['Çay', 2]], 'PREPARING'], ['Derya', [['Cappuccino', 2], ['Simit', 2]], 'PREPARING'], ['Umut', [['Taze Portakal Suyu', 2]], 'SENT'],
  ];
  for (const [ad, satir, durum] of tezgah) {
    const a = await ac(E, { customerName: ad }, satir, { t: kasa });
    if (durum !== 'SENT') await mutfakta(a.id, durum);
  }

  // ---- Şikâyetler: açıklama bekleyen, müşteriye dönülecek, kapanmış --------------------
  const sikayet = async (govde, ...adimlar) => {
    const r = await sahip('POST', `/pos/complaints/${sube.id}`, govde);
    for (const a of adimlar) await sahip('POST', `/pos/complaints/${sube.id}/${r.id ?? r.complaint.id}/action`, a);
  };
  await sikayet({ source: 'PHONE', summary: 'Cumartesi kahvaltısında çaylar 25 dakika gecikti.', category: 'WAITING', stars: 2 },
    { action: 'EXPLAIN', note: 'Çay ocağı sabah 40 dakika kapalı kaldı, o sırada servis tek kişiydi.' }, { action: 'REPLY', note: 'Aranıp özür dilendi, sonraki kahvaltıda çay ikramı yazıldı.', channel: 'NO_CONTACT' }, { action: 'CLOSE', note: 'Müşteri memnun ayrıldı.', satisfied: true });
  await sikayet({ source: 'GOOGLE', summary: 'Burger soğuk geldi, değiştirilmesi uzun sürdü.', category: 'PRODUCT', stars: 2 },
    { action: 'EXPLAIN', note: 'Tabak geçişte 6 dakika beklemiş. Yenisi 12 dakikada çıktı, hesaptan düşüldü.' });
  await sikayet({ source: 'IN_PERSON', summary: 'Hesapta içmedikleri iki limonata yazılmış.', category: 'BILLING', stars: 3, tableId: masa('B 2') });
  await sikayet({ source: 'WHATSAPP', summary: 'Paket siparişte çatal bıçak unutulmuş.', category: 'SERVICE', stars: 3 });

  // ---- Reçete: köftenin yanındakiler de yazılı; Alsancak deposunda yarım kalmış sayım -------
  const stok = (await sahip('GET', `/stock/products?businessId=${isl}`)).items;
  const malzeme = (ad, miktar) => { const u = stok.find((x) => x.name === ad) ?? (() => { throw new Error(`Stok ürünü yok: ${ad}`); })(); return { productId: u.id, quantity: miktar, unitId: u.unit.id }; };
  const kofte = (await sahip('GET', `/stock/recipes?businessId=${isl}&q=Izgara`)).items.find((r) => r.name === 'Izgara Köfte');
  await sahip('PUT', `/stock/recipes/${kofte.recipeId}`, { lines: [malzeme('Dana kıyma', 0.2), malzeme('Domates', 0.1), malzeme('Marul', 0.05), malzeme('Un', 0.02), malzeme('Tereyağı', 0.01), malzeme('Yumurta', 0.25), malzeme('Limon', 0.03)], groups: [] });
  const depo = (await sahip('GET', `/stock/warehouses?businessId=${isl}`)).items.find((d) => d.name === 'Ana Depo' && d.branchId === sube.id);
  await sahip('POST', '/stock/counts', { warehouseIds: [depo.id] });
  const sayim = (await sahip('GET', `/stock/counts?businessId=${isl}&status=OPEN`)).items.find((c) => c.warehouseId === depo.id || c.branchName === 'Alsancak');
  const kart = await sahip('GET', `/stock/counts/${sayim.id}`);
  // Reyondaki ilk otuz ürün sayılmış; birkaçı kayıttan biraz eksik, gerisi tutuyor.
  await sahip('POST', `/stock/counts/${sayim.id}/entries`, { entries: kart.lines.slice(0, 30).map((l, i) => ({ productId: l.productId, quantity: Math.max(0, Math.round(((l.expectedQuantity ?? 5) - (i % 7 === 3 ? 1 : 0)) * 10) / 10) })) });

  // ---- QR menü: sipariş ve garson çağrısı açık -------------------
  const qr = async (tema) => {
    const m = await sahip('GET', `/pos/delivery/${sube.id}`);
    const g = m.qr;
    const { products: eskiler = [], ...kalan } = g;
    const alan = ['published', 'orders', 'calls', 'showRequestPrice', 'validateProductRequest', 'gps', 'start', 'end', 'color', 'theme', 'wifi', 'social', 'reviews', 'logo', 'cover'];
    const temel = Object.fromEntries(alan.map((k) => [k, kalan[k] ?? '']));
    const varolan = new Map(eskiler.map((p) => [p.itemId, p]));
    const ACIKLAMA = { Espresso: 'Tek shot, yoğun ve kısa.', 'Kaşarlı Tost': 'Bol kaşar, tereyağında kızarmış.', 'Kaşarlı Omlet': 'Üç yumurta, eritilmiş kaşar.', 'Klasik Burger': '150 gram dana köfte, cheddar, turşu.', 'Mercimek Çorbası': 'Limon ve kıtır ekmekle.', 'Pizza Margarita': 'Domates, mozzarella, fesleğen.' };
    const products = tm.items.map((u, rank) => { const p = varolan.get(u.id); return { itemId: u.id, hidden: false, rank, description: p?.description || ACIKLAMA[u.name] || '', allergens: p?.allergens ?? '' }; });
    const ayar = { ...temel, published: true, orders: true, calls: true, showRequestPrice: true, gps: false, color: '#167461', theme: tema, start: '08:00', end: '23:00', products };
    await sahip('POST', `/pos/delivery/${sube.id}/menu`, ayar);
    return ayar;
  };
  const qrAyar = await qr('LIGHT');
  const { menuToken } = await apiModul('pos/qr/menu.js');
  // Masadan sipariş yalnız adisyonu açık masada verilir.
  const kod = (ad) => menuToken({ accountId: sahip.hesap, branchId: sube.id, tableId: masa(ad) });

  // Gün içinde biriken bildirimler okunmuş.
  for (const o of [sahip, await ben('Zeynep Aydın'), await ben('Ece Demir')]) await o('POST', '/notifications/read-all');

  const son = {
    an: simdi().toISOString(),
    sahip: { jeton: sahip.jeton, hesap: sahip.hesap, uyelik: (await sahip('GET', '/me/access')).membershipId }, isletme: isl, sube: sube.id, subeler: subeler.map((s) => [s.name, s.id]),
    kasa: kasa.anahtar, el: el.anahtar, cep: cep.anahtar, mutfak: mutfak.anahtar, uyeler: { ece, zeynep, elif, can }, pin: { ece: pin(ece), zeynep: pin(zeynep), elif: pin(elif), can: pin(can) },
    masalar: masalar.map((m) => [m.name, m.id]), sayim: sayim.id, m5: m5.id, m2: m2.id, pano: pano.path, panoKoyu: panoKoyu.path, qr: kod('Masa 7'), qrAyar, uye: (await sahip('GET', `/mobile-admin?businessId=${isl}`)).appToken,
  };
  writeFileSync(VERI, JSON.stringify(son, null, 1));
  return son;
}
export { istek };
