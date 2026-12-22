/**
 * Demo verisi: açık kasa, adisyonlar, mutfak, paket, sadakat ve QR menü
 * (bkz. `demo-ornek.ts`).
 *
 * Satış ekranı işlemleri gerçek bir terminalden geçer: her şubeye geçici
 * "Demo kurulum" terminalleri eşlenir, garson ve kasiyer rastgele PIN'le girer, iş
 * bitince terminaller kaldırılır. Kasa şubeye aittir; açık adisyonlar ve açık kasa
 * günü sonradan eşlenen terminalde aynen görünür. PIN'ler hiçbir yere yazılmaz;
 * hesap sahibi panelden yenisini verir.
 *
 * Paket servis yalnız işletmenin kendi siparişleridir (telefon ve gel-al).
 */
import { randomInt, randomUUID } from 'node:crypto';

import { pinProblem } from '../pos/pin';
import type { OrnekContext } from './demo-ornek';

/** Açık bırakılan kasanın açılış parası: önceki kapanışların devri (2.000 TL). */
const OPENING = 200_000;

/** Uydurma numara: 0500 000 ile başlar, kimseye ait değildir. */
const fakePhone = (n: number) => `0500 000 ${String(Math.floor(n / 100)).padStart(2, '0')} ${String(n % 100).padStart(2, '0')}`;

const LOYAL: { name: string; visits: number }[] = [
  { name: 'Aslı Deneme', visits: 9 },
  { name: 'Baran Örnek', visits: 7 },
  { name: 'Ceren Misal', visits: 6 },
  { name: 'Doruk Deneme', visits: 5 },
  { name: 'Esra Örnek', visits: 5 },
  { name: 'Fırat Misal', visits: 4 },
  { name: 'Gülce Deneme', visits: 4 },
  { name: 'Harun Örnek', visits: 3 },
  { name: 'Ilgın Misal', visits: 3 },
  { name: 'Jale Deneme', visits: 2 },
  { name: 'Koray Örnek', visits: 2 },
  { name: 'Lale Misal', visits: 1 },
];

const DELIVERY_CUSTOMERS = [
  { name: 'Mina Deneme', address: 'Örnek Mah. Deneme Sk. No: 1 D: 4, Konak / İzmir', label: 'Ev', note: 'Zil çalışmıyor, arayın.' },
  { name: 'Onat Örnek', address: 'Örnek Mah. Misal Cd. No: 12 K: 3, Konak / İzmir', label: 'İş', note: 'Danışmaya bırakılabilir.' },
  { name: 'Pelin Misal', address: 'Deneme Mah. Örnek Sk. No: 7 D: 2, Konak / İzmir', label: 'Ev', note: '' },
  { name: 'Rüzgar Deneme', address: 'Deneme Mah. Sahil Sk. No: 21 D: 9, Konak / İzmir', label: 'Ev', note: 'Kapıda köpek var.' },
  { name: 'Sude Örnek', address: 'Misal Mah. Çınar Cd. No: 3 D: 1, Konak / İzmir', label: 'Ev', note: '' },
];

/** QR menüde görünen açıklama ve alerjenler. */
const MENU_TEXT: Record<string, [string, string]> = {
  'Türk Kahvesi': ['Bakır cezvede, közde pişmiş gibi ağır ağır.', ''],
  Latte: ['Çift espresso ve kadifemsi süt.', 'Süt'],
  Cappuccino: ['Espresso, sıcak süt ve bol köpük.', 'Süt'],
  'Filtre Kahve': ['Günün çekirdeği, taze demleme.', ''],
  Americano: ['Espresso ve sıcak su.', ''],
  Çay: ['Demlikten, ince belli bardakta.', ''],
  'Buzlu Latte': ['Espresso, soğuk süt ve buz.', 'Süt'],
  'Ev Yapımı Limonata': ['Taze limon, nane ve az şeker.', ''],
  'Taze Portakal Suyu': ['Sipariş gelince sıkılır.', ''],
  'Serpme Kahvaltı (2 kişilik)': ['Peynirler, zeytin, bal, tereyağı, yumurta, simit ve çay.', 'Gluten, süt, yumurta, susam'],
  Menemen: ['Domates, tereyağı ve üç yumurta.', 'Yumurta, süt'],
  'Avokadolu Tost': ['Kızarmış ekmekte avokado, beyaz peynir ve limon.', 'Gluten, süt'],
  'Tavuklu Sezar Salata': ['Izgara tavuk, marul, parmesan ve kruton.', 'Gluten, süt, yumurta'],
  'Izgara Köfte': ['200 gram dana köfte, közlenmiş domates.', ''],
  'Fettuccine Alfredo': ['Krema, parmesan ve tavuk.', 'Gluten, süt'],
  Cheesecake: ['Günlük, dilim.', 'Gluten, süt, yumurta'],
  'San Sebastian': ['Ortası akışkan, dilim.', 'Süt, yumurta'],
  Brownie: ['Bitter çikolatalı, ılık servis.', 'Gluten, süt, yumurta'],
  Kruvasan: ['Tereyağlı, sabah fırından.', 'Gluten, süt'],
};

type Ticket = { id: string; version: number; status: string; remaining: number; total: number; lines: { id: string }[] };
type Pick = { name: string; n?: number; note?: string; options?: string[] };

export async function seedOrnekKasa(ctx: OrnekContext) {
  const kitchenProfile = await seedStations(ctx);
  const members = await seedLoyalty(ctx);
  await seedQrAndDelivery(ctx);
  for (let i = 0; i < ctx.branches.length; i++) await seedTill(ctx, i, members, kitchenProfile);
}

/** Hazırlama istasyonları ve kategori yönlendirmesi: kahve bara, yemek sıcağa düşer. */
async function seedStations(ctx: OrnekContext) {
  const { call, owner, businessId, bump } = ctx;
  await call(owner, 'POST', '/pos/stations/seed-defaults', { businessId, preset: 'RESTAURANT' });
  const s = await call<{ categories: { menuCategoryId: string; stationId: string | null }[] }>(owner, 'GET', `/pos/stations/suggestions?businessId=${businessId}`);
  const categories = s.categories.filter((c) => c.stationId).map((c) => ({ menuCategoryId: c.menuCategoryId, stationIds: [c.stationId!] }));
  await call(owner, 'PUT', '/pos/routes', { businessId, categories });
  bump('mutfak istasyonu', new Set(categories.map((c) => c.stationIds[0])).size);
  // Mutfak ekranı terminal türüdür: hesap sahibi bir tableti bu profille eşler.
  return (await call<{ id: string }>(owner, 'POST', '/pos/terminal-profiles', { businessId, name: 'Mutfak ekranı', role: 'KDS', settings: {} })).id;
}

/** Sadakat üyeleri: puanlar geçmiş günlerin gerçek fişlerinden kazanılmıştır. */
async function seedLoyalty(ctx: OrnekContext) {
  const { call, owner, businessId, branches, db, accountId, bump } = ctx;
  await call(owner, 'PUT', '/loyalty/program', { businessId, type: 'POINTS', active: true, name: 'Kıyı Puan', earnRateBp: 500, minSpend: 10_000, codeFormat: 'QR', cardTitle: 'Kıyı Kahve müdavimi' });
  // Kart ve nakit ödenmiş geçmiş fişler; her fiş en çok bir üyeye yazılır.
  const receipts = await db.run({ accountId }, (tx) =>
    tx.sale.findMany({
      where: { businessId, type: 'SALE', status: 'COMPLETED', total: { gte: 15_000 }, businessDate: { gte: new Date(`${ctx.start}T00:00:00Z`), lt: new Date(`${ctx.today}T00:00:00Z`) } },
      select: { id: true, branchId: true, total: true, soldAt: true, receiptNo: true },
      orderBy: [{ soldAt: 'desc' }, { id: 'asc' }],
    }),
  );
  const out: { id: string; name: string; phone: string; code: string }[] = [];
  const taken = new Set<string>();
  for (const [i, p] of LOYAL.entries()) {
    const branch = branches[i % branches.length];
    const phone = fakePhone(100 + i);
    const m = await call<{ id: string; code: string }>(owner, 'POST', '/loyalty/members', { businessId, name: p.name, phone, consent: true, branchId: branch.id });
    bump('sadakat üyesi');
    out.push({ id: m.id, name: p.name, phone, code: m.code });
    const pool = receipts.filter((r) => r.branchId === branch.id && !taken.has(r.id));
    const step = Math.max(1, Math.floor(pool.length / (p.visits + 1)));
    const mine = Array.from({ length: p.visits }, (_, k) => pool[(i * 3 + k * step) % Math.max(1, pool.length)]).filter((r, k, all) => r && all.indexOf(r) === k);
    if (!mine.length) continue;
    for (const r of mine.sort((a, b) => a.soldAt.getTime() - b.soldAt.getTime())) {
      taken.add(r.id);
      const note = `Fiş ${r.receiptNo}`;
      await call(owner, 'POST', `/loyalty/members/${m.id}/earn`, { branchId: branch.id, amount: r.total, note });
      bump('sadakat alışverişi');
      // Uç yalnız "şimdi" yazar: hareket fişin anına çekilir ve fişe bağlanır.
      await db.run({ accountId }, (tx) => tx.loyaltyTransaction.updateMany({ where: { memberId: m.id, note, kind: 'EARN' }, data: { createdAt: r.soldAt, saleId: r.id } }));
    }
    const first = mine.reduce((a, r) => (r.soldAt < a ? r.soldAt : a), mine[0].soldAt);
    const last = mine.reduce((a, r) => (r.soldAt > a ? r.soldAt : a), mine[0].soldAt);
    await db.run({ accountId }, (tx) => tx.loyaltyMember.update({ where: { id: m.id }, data: { createdAt: first, consentAt: first, lastVisitAt: last, lastActivityAt: last } }));
    // Birkaç üye puanının yarısını kullandı.
    if (i % 4 === 1) {
      const now = await call<{ balance: number }>(owner, 'GET', `/loyalty/members/${m.id}`);
      const points = Math.floor(now.balance / 200) * 100;
      if (points > 0) {
        await call(owner, 'POST', `/loyalty/members/${m.id}/redeem`, { branchId: branch.id, points, verification: { method: 'CARD', code: m.code }, note: 'Kasada kullandı' });
        bump('puan kullanımı');
      }
    }
  }
  return out;
}

/** Yayında QR menü (sipariş ve çağrı kapalı), paket ayarı ve paket müşterileri. */
async function seedQrAndDelivery(ctx: OrnekContext) {
  const { call, owner, businessId, branches, bump } = ctx;
  const menu = await call<{ items: { id: string; name: string }[] }>(owner, 'GET', `/pos/menu?businessId=${businessId}`);
  const products = menu.items.map((i, rank) => ({ itemId: i.id, hidden: false, rank, description: MENU_TEXT[i.name]?.[0] ?? '', allergens: MENU_TEXT[i.name]?.[1] ?? '' }));
  for (const [b, branch] of branches.entries()) {
    const couriers = ctx.members.filter((m) => m.branchId === branch.id && m.person?.position === 'Garson').map((m) => m.membershipId);
    await call(owner, 'POST', `/pos/delivery/${branch.id}/settings`, { phone: true, assign: true, printOnAccept: false, requireMinutes: false, scheduledOrders: true, alertMinutes: 10, minimum: 15_000, retention: 365, couriers });
    await call(owner, 'POST', `/pos/delivery/${branch.id}/menu`, {
      published: true, orders: false, calls: false, showRequestPrice: true, validateProductRequest: true, gps: false, start: '08:00', end: '23:00', color: '#167461', theme: 'SEA', wifi: '', social: '', reviews: '', logo: '', cover: '', products,
    });
    await call(owner, 'POST', `/pos/delivery/${branch.id}/qr-menu/slug`, { viewId: null, slug: `kiyi-kahve-${branch.key}` });
    bump('yayında QR menü');
    await call(owner, 'POST', `/pos/delivery/${branch.id}/import`, {
      rows: DELIVERY_CUSTOMERS.slice(0, b === 0 ? 5 : 2).map((c, i) => ({ name: c.name, kind: 'Paket müşterisi', phone: fakePhone(200 + b * 20 + i), address: c.address, label: c.label, note: c.note })),
    });
    bump('paket müşterisi', b === 0 ? 5 : 2);
  }
}

const newPin = (used: Set<string>) => {
  let pin: string;
  do pin = String(randomInt(100_000, 1_000_000));
  while (pinProblem(pin) || used.has(pin));
  used.add(pin);
  return pin;
};

/**
 * Ödeme komutunun gövdesi. Bağlı kart cihazı yoksa (`CARD_TERMINAL_DRIVER=none`, menüde
 * `terminalAvailable: false`) kart ayrı cihazda çekilmiş olarak yazılır; satış ekranı da böyle gönderir.
 */
export function paymentBody(menuMethods: { id: string; terminalAvailable?: boolean }[], kind: 'CASH' | 'CARD' | 'MEAL_CARD', paymentMethodId: string, amount: number, last: boolean) {
  const external = kind !== 'CASH' && menuMethods.find((m) => m.id === paymentMethodId)?.terminalAvailable === false;
  return {
    paymentMethodId,
    mode: last ? 'FULL' : 'AMOUNT',
    ...(external ? { amount, externalCardConfirmed: true } : last ? {} : { amount }),
    ...(kind === 'CASH' ? { tendered: amount } : {}),
  };
}

type Terminal = <T = any>(session: string | null, method: string, path: string, body?: unknown) => Promise<T>;

async function seedTill(ctx: OrnekContext, index: number, loyal: { name: string; phone: string }[], kitchenProfile: string) {
  const { call, owner, businessId, baseUrl, bump } = ctx;
  const branch = ctx.branches[index];
  const person = (position: string) => ctx.members.find((m) => m.branchId === branch.id && m.person?.position === position)!;
  const waiter = person('Garson');
  const cashier = person('Kasiyer');
  const used = new Set<string>();
  const pins = new Map([waiter, cashier].map((m) => [m.membershipId, newPin(used)]));
  for (const [id, pin] of pins) await call(owner, 'PUT', `/pos/staff/${id}/pin`, { pin });

  const temporary: string[] = [];
  const terminal = async (name: string): Promise<Terminal> => {
    const paired = await call<{ terminal: { id: string }; deviceToken: string }>(owner, 'POST', '/pos/terminals/pair-here', { branchId: branch.id, name });
    temporary.push(paired.terminal.id);
    return async (session, method, path, body) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${paired.deviceToken}`, ...(session ? { 'x-pos-session': session } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
      return text ? JSON.parse(text) : null;
    };
  };
  try {
    const till = await terminal('Demo kurulum');
    const screen = await terminal('Demo kurulum (mutfak)');
    await call(owner, 'PATCH', `/pos/terminals/${temporary[1]}`, { profileId: kitchenProfile });
    const login = async (id: string) => (await till<{ sessionToken: string }>(null, 'POST', '/pos/session', { membershipId: id, pin: pins.get(id) })).sessionToken;
    const W = await login(waiter.membershipId);
    const C = await login(cashier.membershipId);

    // ---- Kasa günü açılır: devreden 2.000 TL ---------------------------------
    const drawer = await till(C, 'GET', '/pos/drawers');
    await till(C, 'POST', `/pos/drawers/${drawer.id}/open`, { opening: OPENING });
    bump('açık kasa');

    const menu = await till(W, 'GET', '/pos/menu/terminal');
    const itemId = (name: string) => {
      const item = (menu.items as { id: string; name: string }[]).find((i) => i.name === name);
      if (!item) throw new Error(`Menüde ürün yok: ${name}`);
      return item.id;
    };
    const methods = (await call<{ methods: { id: string; kind: string }[] }>(owner, 'GET', `/pos/payment-methods?businessId=${businessId}`)).methods;
    const method = (kind: string) => methods.find((m) => m.kind === kind)!.id;

    const cmd = async (s: string, t: Ticket, type: string, body: Record<string, unknown> = {}) =>
      (await till<{ ticket: Ticket }>(s, 'POST', `/pos/tickets/${t.id}/commands`, { clientOpId: randomUUID(), version: t.version, type, ...body })).ticket;
    const open = async (body: Record<string, unknown>, picks: Pick[], send = true) => {
      let t = (await till<{ ticket: Ticket }>(W, 'POST', '/pos/tickets', { clientOpId: randomUUID(), ...body })).ticket;
      t = await add(t, picks);
      if (send) t = await cmd(W, t, 'SEND');
      bump('açılan adisyon');
      return t;
    };
    const add = async (ticket: Ticket, picks: Pick[]) => {
      let t = ticket;
      for (const p of picks) t = await cmd(W, t, 'ADD_ITEM', { menuItemId: itemId(p.name), quantity: p.n ?? 1, options: optionsOf(menu, p), ...(p.note ? { note: p.note } : {}) });
      return t;
    };
    /** Masayı bırakır: başka terminal adisyonu hemen açabilsin. */
    const leave = async (s: string, t: Ticket) => (await till<{ ticket: Ticket }>(s, 'POST', `/pos/tickets/${t.id}/unlock`)).ticket;
    const take = async (s: string, t: Ticket) => (await till<any>(s, 'POST', `/pos/tickets/${t.id}/lock`)).ticket as Ticket;
    const pay = async (t: Ticket, kinds: ['CASH' | 'CARD' | 'MEAL_CARD', number][]) => {
      // Ödenen adisyonun yemeği çıkmıştır: mutfak ekranında bekleyen iş olarak kalmasın.
      await kitchen(screen, t.id, () => 'SERVED');
      let x = await take(C, await leave(W, t));
      for (const [i, [kind, share]] of kinds.entries()) {
        const last = i === kinds.length - 1;
        const amount = last ? x.remaining : Math.round((x.remaining * share) / 100) * 100;
        x = await cmd(C, x, 'PAY', paymentBody(menu.paymentMethods, kind, method(kind), amount, last));
      }
      if (x.status === 'OPEN') x = await cmd(C, x, 'CLOSE');
      bump('kapanan adisyon');
      return x;
    };

    const floor = await till(W, 'GET', '/pos/floor');
    const tablesOf = (area: string) => {
      const a = (floor.areas as any[]).find((x) => x.name === area)!;
      return ((a.tables ?? (floor.tables as any[]).filter((t) => t.areaId === a.id)) as { id: string }[]).map((t) => t.id);
    };
    const salon = tablesOf('Salon');
    const garden = tablesOf('Bahçe');

    // ---- Bugün kapanan satışlar ------------------------------------------------
    // Kartla ödenen, iadesi denenebilecek satış; üyenin telefonuyla puan da kazanır.
    let paid = await open({ tableId: salon[6], guestCount: 2 }, [{ name: 'Latte', options: ['Boy:Büyük'] }, { name: 'Türk Kahvesi' }]);
    paid = await cmd(W, paid, 'SET_CUSTOMER', { customer: loyal[index].phone });
    await pay(paid, [['CARD', 1]]);
    await pay(await open({ customerName: 'Tezgâh' }, [{ name: 'Filtre Kahve' }, { name: 'Kruvasan' }]), [['CASH', 1]]);
    if (index === 0) await pay(await open({ tableId: garden[5], guestCount: 3 }, [{ name: 'Menemen' }, { name: 'Çay', n: 3 }, { name: 'Cheesecake' }]), [['CASH', 0.5], ['CARD', 1]]);

    // ---- Açık masalar ------------------------------------------------------------
    const first = await open({ tableId: salon[0], guestCount: 3 }, [
      { name: 'Latte', options: ['Boy:Büyük', 'Süt:Yulaf sütü', 'Ekstralar:Karamel şurup'] },
      { name: 'Cappuccino' },
      { name: 'Avokadolu Tost', note: 'Limonu ayrı gelsin' },
      { name: 'Cheesecake' },
    ]);
    if (index === 0) {
      // Dört kişi, hesap istendi, dörde bölünecek.
      let split = await open({ tableId: salon[2], guestCount: 4 }, [
        { name: 'Izgara Köfte', n: 2, options: ['Pişme derecesi:İyi pişmiş'], note: 'Soğansız' },
        { name: 'Tavuklu Sezar Salata', note: 'Sos ayrı' },
        { name: 'Fettuccine Alfredo' },
        { name: 'Ev Yapımı Limonata', n: 2 },
        { name: 'Çay', n: 2 },
      ]);
      split = await cmd(W, split, 'SET_STAGE', { stage: 'BILL' });
      split = await cmd(W, split, 'SET_SPLIT', { split: { mode: 'EQUAL', parts: 4 } });
      const breakfast = await open({ tableId: garden[0], guestCount: 2 }, [{ name: 'Serpme Kahvaltı (2 kişilik)' }, { name: 'Türk Kahvesi', n: 2, note: 'Orta şekerli' }]);
      const noted = await cmd(W, breakfast, 'SET_TICKET_NOTE', { ticketNote: 'Bebek sandalyesi istendi.' });
      const late = await open({ tableId: garden[3], guestCount: 2 }, [{ name: 'San Sebastian', n: 2 }, { name: 'Buzlu Latte', n: 2, options: ['Süt:Laktozsuz süt'], note: 'Buzsuz' }]);

      await kitchen(screen, breakfast.id, () => 'READY');
      await kitchen(screen, first.id, (i) => (['READY', 'SERVED', 'PREPARING', 'SENT'] as const)[i % 4]);
      await kitchen(screen, split.id, (i) => (i < 2 ? 'PREPARING' : 'SENT'));
      // Sonradan eklenen, henüz mutfağa gönderilmemiş iki çay.
      const more = await add(await fresh(till, W, late.id), [{ name: 'Çay', n: 2 }]);
      for (const t of [split, noted, more]) await leave(W, await fresh(till, W, t.id));
    } else {
      await kitchen(screen, first.id, (i) => (i === 0 ? 'READY' : 'PREPARING'));
    }
    await leave(W, await fresh(till, W, first.id));
    // Tezgâhtan gel-al: masasız açık adisyon, "Paket olacak" notuyla.
    await leave(W, await open({ customerName: 'Tuna' }, [{ name: 'Americano', options: ['Boy:Küçük'], note: 'Paket olacak' }, { name: 'Brownie', note: 'Paket olacak' }]));

    // ---- Paket ve gel-al (kendi kuryemiz) -----------------------------------------
    const customers = await call<any[]>(owner, 'POST', `/pos/delivery/${branch.id}/customers`, { query: '' });
    const order = async (c: number, type: 'DELIVERY' | 'TAKEAWAY', channel: 'CASH' | 'CARD', items: [string, number][], note?: string) => {
      const who = customers[c % customers.length];
      bump(type === 'DELIVERY' ? 'paket sipariş' : 'gel-al sipariş');
      return till<{ id: string; ticketId: string }>(C, 'POST', '/pos/terminal/delivery/orders', {
        clientOpId: randomUUID(), orderType: type, paymentChannel: channel, customerId: who.id, ...(type === 'DELIVERY' ? { addressId: who.addresses[0].id } : {}), ...(note ? { note } : {}),
        items: items.map(([name, quantity]) => ({ menuItemId: itemId(name), quantity })),
      });
    };
    const steps = async ({ id, ticketId }: { id: string; ticketId: string }, ...actions: [string, object?][]) => {
      for (const [action, extra] of actions) await till(C, 'POST', `/pos/terminal/delivery/orders/${id}`, { action, ...extra });
      // Hazırlanıp yola çıkan ya da teslim edilen paket mutfakta bekliyor görünmesin.
      if (actions.some(([action]) => action === 'prepared')) await kitchen(screen, ticketId, () => (actions.at(-1)![0] === 'prepared' ? 'READY' : 'SERVED'));
    };
    const shift = await till<{ id: string }>(W, 'POST', '/pos/terminal/delivery/shift/open', { membershipId: waiter.membershipId });
    const ready: [string, object?][] = [['approve', { minutes: 20 }], ['prepared']];
    const road: [string, object?][] = [...ready, ['call', { shiftId: shift.id }], ['handover']];
    await steps(await order(0, 'DELIVERY', 'CASH', [['Izgara Köfte', 1], ['Ev Yapımı Limonata', 1]]), ...road, ['deliver']);
    await steps(await order(1, 'TAKEAWAY', 'CARD', [['Paket Kahve 250 g', 1]]), ...ready, ['deliver']);
    await order(1, 'DELIVERY', 'CARD', [['Tavuklu Sezar Salata', 1], ['Buzlu Latte', 1]], 'Sos ayrı olsun.');
    if (index === 0) {
      await steps(await order(2, 'DELIVERY', 'CARD', [['Fettuccine Alfredo', 2]]), ...road, ['deliver']);
      await steps(await order(3, 'DELIVERY', 'CASH', [['Menemen', 1], ['Kruvasan', 2]], 'Kapıda para üstü gerekecek.'), ...road);
      await steps(await order(4, 'DELIVERY', 'CARD', [['San Sebastian', 2]]), ['approve', { minutes: 30 }]);
      await steps(await order(0, 'TAKEAWAY', 'CARD', [['Avokadolu Tost', 1], ['Americano', 1]]), ...ready);
      await steps(await order(2, 'DELIVERY', 'CASH', [['Brownie', 1]]), ['reject', { reason: 'Müşteri vazgeçti' }]);
    }
  } finally {
    // Kurulumun PIN'lerini kimse bilmez: panelde "PIN var" görünmesin, hesap sahibi yenisini versin.
    for (const id of pins.keys()) await call(owner, 'DELETE', `/pos/staff/${id}/pin`);
    // Geçici terminaller kalkar; hesap sahibi kendi cihazını "Ana kasa" olarak eşler.
    for (const id of temporary) await call(owner, 'DELETE', `/pos/terminals/${id}`);
  }
}

/** Adisyonun güncel hâli (mutfak ekranı sürümünü ilerletmiş olabilir). */
async function fresh(till: Terminal, session: string, id: string): Promise<Ticket> {
  const r = await till<any>(session, 'GET', `/pos/tickets/${id}`);
  return r.ticket ?? r;
}

/** Mutfak ekranındaki kalemleri istenen duruma getirir (SENT: dokunulmaz). */
async function kitchen(screen: Terminal, ticketId: string, stateOf: (i: number) => 'SENT' | 'PREPARING' | 'READY' | 'SERVED') {
  const state = await screen(null, 'GET', '/pos/kds/state');
  const items = (state.orders as any[]).filter((o) => o.ticketId === ticketId).flatMap((o) => o.items as { id: string; version: number }[]);
  for (const [i, item] of items.entries()) {
    const status = stateOf(i);
    if (status !== 'SENT') await screen(null, 'POST', `/pos/kds/items/${item.id}/status`, { status, version: item.version });
  }
}

/** "Grup:Seçenek" listesini kimliğe çevirir; ürünün yazılmayan zorunlu gruplarına varsayılanı ekler. */
function optionsOf(menu: any, p: Pick): { optionId: string }[] {
  const item = (menu.items as any[]).find((i) => i.name === p.name)!;
  const groups = (menu.optionGroups as { id: string; name: string; minSelect: number; options: { id: string; name: string; isDefault: boolean }[] }[]).filter((g) => (item.groupIds ?? []).includes(g.id));
  return groups.flatMap((g) => {
    const wanted = (p.options ?? []).filter((x) => x.startsWith(`${g.name}:`)).map((x) => x.slice(g.name.length + 1));
    const picked = wanted.length ? g.options.filter((o) => wanted.includes(o.name)) : g.minSelect > 0 ? g.options.filter((o) => o.isDefault) : [];
    if (picked.length < wanted.length) throw new Error(`${p.name}: seçenek yok (${wanted.join(', ')})`);
    return picked.map((o) => ({ optionId: o.id }));
  });
}
