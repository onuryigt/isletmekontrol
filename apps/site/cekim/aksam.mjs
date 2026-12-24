/**
 * Gün sonu ekranlarının verisi: öğleden sonra ve akşamın satışları, sonra bütün masalar kapanır,
 * paketler teslim edilir, kurye nakdini kasaya bırakır. Beklenen tutarı program kendisi hesaplar.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { oturum, terminal, yeniNo } from './istemci.mjs';
import { ilerlet, simdi } from './ortam.mjs';
import { VERI } from './veri.mjs';

/** Yarım saatte bir girilen hesaplar: [ödeme, [ürün, adet]...]. */
const HESAPLAR = [
  [['CARD', ['Latte', 2], ['Cheesecake', 1]], ['CASH', ['Çay', 4], ['Simit', 2]], ['CARD', ['Flat White', 2], ['Tiramisu', 2]]],
  [['CASH', ['Türk Kahvesi', 3], ['Sütlaç', 1]], ['CARD', ['Cold Brew', 2], ['Brownie', 1]], ['CASH', ['Filtre Kahve', 2], ['Kruvasan', 2]]],
  [['CARD', ['Cappuccino', 3], ['Cheesecake', 2]], ['CASH', ['Ev Yapımı Limonata', 2], ['Kaşarlı Tost', 2]]],
  [['CARD', ['Klasik Burger', 2], ['Kola', 2]], ['CASH', ['Mercimek Çorbası', 2], ['Çay', 2]], ['CARD', ['Pizza Margarita', 2], ['Ayran', 2]]],
  [['CARD', ['Izgara Köfte', 4], ['Ayran', 4], ['Sütlaç', 2]], ['CASH', ['Tavuklu Sezar Salata', 2], ['Su', 2]]],
  [['CARD', ['Fettuccine Alfredo', 2], ['Ev Yapımı Limonata', 2]], ['CASH', ['Izgara Köfte', 2], ['Kola', 2]], ['CARD', ['Klasik Burger', 3], ['Ayran', 3]]],
  [['CARD', ['Pizza Margarita', 1], ['Mercimek Çorbası', 2], ['Kola', 3]], ['CASH', ['Türk Kahvesi', 4], ['Tiramisu', 2]]],
  [['CASH', ['Sıcak Çikolata', 2], ['Brownie', 2]], ['CARD', ['Türk Kahvesi', 2], ['Sütlaç', 2]]],
];

export async function aksam() {
  const v = JSON.parse(readFileSync(VERI, 'utf8'));
  const kasa = terminal(v.kasa);
  const E = (await kasa(null, 'POST', '/pos/session', { membershipId: v.uyeler.elif, pin: v.pin.elif })).sessionToken;
  const tm = await kasa(E, 'GET', '/pos/menu/terminal');
  const urun = (ad) => tm.items.find((u) => u.name === ad) ?? (() => { throw new Error(`Ürün yok: ${ad}`); })();
  const zorunlu = (u) => tm.optionGroups.filter((g) => (u.groupIds ?? []).includes(g.id) && g.minSelect > 0).flatMap((g) => g.options.filter((o) => o.isDefault)).map((o) => ({ optionId: o.id }));
  const komut = async (a, type, ek = {}) => (await kasa(E, 'POST', `/pos/tickets/${a.id}/commands`, { clientOpId: yeniNo(), version: a.version, type, ...ek })).ticket;
  const yontemler = (await (await oturum('demo@kiyikahve.test'))('GET', `/pos/payment-methods?businessId=${v.isletme}`)).methods;
  const ode = async (a, tur) => {
    if (a.remaining > 0) {
      const y = yontemler.find((m) => m.kind === tur);
      const dis = tur !== 'CASH' && tm.paymentMethods.find((m) => m.id === y.id)?.terminalAvailable === false;
      a = await komut(a, 'PAY', { paymentMethodId: y.id, mode: 'FULL', ...(dis ? { amount: a.remaining, externalCardConfirmed: true } : {}), ...(tur === 'CASH' ? { tendered: a.remaining } : {}) });
    }
    if (a.status === 'OPEN') a = await komut(a, 'CLOSE');
    await kasa(E, 'POST', `/pos/tickets/${a.id}/unlock`).catch(() => undefined);
  };

  // Bekleyen paketler yola çıkar ve teslim edilir; kurye vardiyasını kapatıp nakdini bırakır.
  const teslimat = async () => { const t = await kasa(E, 'GET', '/pos/terminal/delivery'); return { ...t, shifts: (t.shifts ?? t.couriers ?? []).filter((x) => x.id && !x.closedAt) }; };
  const { orders, shifts } = await teslimat();
  await ilerlet(25);
  for (const p of orders) {
    const adimlar = { PENDING: ['approve', 'prepared', 'call', 'handover', 'deliver'], ACCEPTED: ['prepared', 'call', 'handover', 'deliver'], APPROVED: ['prepared', 'call', 'handover', 'deliver'], READY: ['call', 'handover', 'deliver'], CALLED: ['handover', 'deliver'], HANDOVER: ['deliver'], ARRIVED: ['deliver'] }[p.status] ?? [];
    for (const action of adimlar) {
      if (p.orderType === 'TAKEAWAY' && ['call', 'handover'].includes(action)) continue;
      await kasa(E, 'POST', `/pos/terminal/delivery/orders/${p.id}`, { action, ...(action === 'approve' ? { minutes: 30 } : {}), ...(action === 'call' ? { shiftId: shifts[0].id } : {}) });
    }
  }
  const el = terminal(v.el);
  for (const s of (await teslimat()).shifts) {
    const ad = Object.keys(v.uyeler).find((k) => v.uyeler[k] === s.membershipId);
    const o = (await el(null, 'POST', '/pos/session', { membershipId: s.membershipId, pin: v.pin[ad] })).sessionToken;
    await el(o, 'POST', '/pos/terminal/delivery/shift/close', { membershipId: s.membershipId, shiftId: s.id });
  }

  // Öğlenin masaları ve tezgâh siparişleri ödenir.
  const acik = await kasa(E, 'GET', '/pos/tickets');
  let i = 0;
  for (const { id } of acik.items ?? acik.tickets ?? acik) {
    await kasa(E, 'POST', `/pos/tickets/${id}/lock`);
    const r = await kasa(E, 'GET', `/pos/tickets/${id}`);
    await ode(r.ticket ?? r, i++ % 3 ? 'CARD' : 'CASH');
  }
  const masa = v.masalar.find((m) => m[0] === 'Masa 6')[1];
  for (const grup of HESAPLAR) {
    await ilerlet(62);
    for (const [tur, ...satirlar] of grup) {
      let a = (await kasa(E, 'POST', '/pos/tickets', { clientOpId: yeniNo(), tableId: masa, guestCount: 2 })).ticket;
      for (const [ad, adet] of satirlar) a = await komut(a, 'ADD_ITEM', { menuItemId: urun(ad).id, quantity: adet, options: zorunlu(urun(ad)) });
      await ode(await komut(a, 'SEND'), tur);
    }
  }
  const son = { ...v, aksamAn: simdi().toISOString() };
  writeFileSync(VERI, JSON.stringify(son, null, 1));
  const gun = await kasa(E, 'GET', '/pos/day-end');
  if (gun.control.open.length || gun.control.pending || gun.control.couriers || gun.control.approvals) throw new Error(`Gün kapanmaya hazır değil: ${JSON.stringify(gun.control).slice(0, 600)}`);
  return son;
}

/**
 * Kasiyerin sayacağı para: günü bir kez kapatıp programın beklediği tutar okunur, sayım bundan 20 lira eksik yazılır.
 * Bu deneme kapanışı saklanmaz, çekim `gun` anına dönerek yapılır.
 */
export async function beklenen() {
  const v = JSON.parse(readFileSync(VERI, 'utf8'));
  const kasa = terminal(v.kasa);
  const E = (await kasa(null, 'POST', '/pos/session', { membershipId: v.uyeler.elif, pin: v.pin.elif })).sessionToken;
  const { session } = await kasa(E, 'GET', '/pos/day-end');
  await kasa(E, 'POST', '/pos/day-end', { sessionId: session.id, reason: 'Deneme', print: false, banks: [{ name: 'Kart', amount: 0 }], carryOver: 0, mobile: 0, cash: 0 });
  const kapanis = (await (await oturum('demo@kiyikahve.test'))('GET', `/pos-admin/drawers/${v.sube}`)).sessions.find((x) => x.id === session.id);
  const sistem = kapanis.system ?? kapanis.snapshot?.system ?? (() => { throw new Error(`Kapanış okunamadı: ${JSON.stringify(kapanis).slice(0, 900)}`); })();
  let kalan = Math.floor(sistem.cash / 100) - 20;
  const kupur = [];
  for (const [deger, pay] of [[200, 0.62], [100, 0.7], [50, 0.7], [20, 0.6], [10, 0.6], [5, 1]]) {
    const adet = Math.floor((kalan * pay) / deger);
    kupur.push([deger, adet]);
    kalan -= adet * deger;
  }
  if (kalan) kupur.push([1, kalan]);
  writeFileSync(VERI, JSON.stringify({ ...v, sayimKupur: kupur, sayimKart: (sistem.card / 100).toFixed(2).replace('.', ',') }, null, 1));
}
