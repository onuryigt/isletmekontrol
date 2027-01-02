import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';

import { signup } from './helpers';
import { MobileKit, mobileKit } from './mobil-tekrar-kit';
import { istAt, istDayAgo } from './saat-kit';

jest.setTimeout(240_000);

/** Müşteri uygulaması raporu satış raporuyla aynı günü ve tutarı verir; iptal girmez, iade düşer. */
describe('müşteri uygulaması raporu', () => {
  let k: MobileKit;
  let m: Awaited<ReturnType<MobileKit['member']>>;
  let n: Awaited<ReturnType<MobileKit['member']>>;
  type Row = Record<string, any>;
  const utc = (at: Date) => at.toISOString().slice(0, 23).replace('T', ' ');
  const report = async (q: object = {}) => (await k.a.api.get('/mobile-admin/reports').query({ ...k.q, ...q }).expect(200)).body as Row;
  const sales = async (from: string, to: string) => (await k.a.api.get('/sales/summary').query({ ...k.q, from, to }).expect(200)).body as Row;
  const order = async (quantity: number, who = m, payMode = 'APP') => {
    const o = await k.tableOrder(quantity);
    const link = (await o.link(who, payMode).expect(201)).body as Row;
    return { ticketId: o.ticketId, orderId: (link.order?.id ?? link.id) as string, paymentId: link.payment?.id as string };
  };
  /** Siparişi, ödemesini ve satışını o ana taşır (gün, veritabanının kendi kuralıyla yeniden hesaplanır). */
  const at = async (o: { ticketId: string; paymentId?: string }, when: Date) => {
    await k.db.query('UPDATE mobile_orders SET created_at = $2 WHERE ticket_id = $1', [o.ticketId, utc(when)]);
    if (o.paymentId) await k.db.query('UPDATE mobile_payments SET created_at = $2 WHERE id = $1', [o.paymentId, utc(when)]);
    await k.db.query('UPDATE sales SET sold_at = $2 WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)', [o.ticketId, utc(when)]);
  };
  // Şubenin günü 04:00'te döner: gece yarısından sonra koşan testte iade hâlâ önceki iş günündedir.
  const CUTOFF = 4;
  const PAST = Date.now() < istAt(0, CUTOFF).getTime() ? 1 : 0;
  const TODAY = istDayAgo(PAST);
  const D = istDayAgo(PAST + 1);
  const BEFORE = istDayAgo(PAST + 2);
  let partial: Awaited<ReturnType<typeof order>>;
  let night: Awaited<ReturnType<typeof order>>;

  beforeAll(async () => {
    k = await mobileKit();
    m = await k.member('Gece Üyesi');
    n = await k.member('Gündüz Üyesi');
    await k.db.query('UPDATE branches SET day_cutoff_hour = $2 WHERE id = $1', [k.a.branchId, CUTOFF]);
    // Dün 14:00 (2 adet, biri iade), dün 02:00 (önceki iş günü), dün 15:00 iptal.
    partial = await order(2);
    const line = (await k.ticket(partial.ticketId)).lines[0].id;
    expect((await k.cmd(partial.ticketId, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: line, quantity: 1 }] })).status).toBe(200);
    await at(partial, istAt(PAST + 1, 14));
    night = await order(1, n);
    await at(night, istAt(PAST + 1, 2));
    const gone = await order(3, m, 'CASHIER');
    expect((await k.cmd(gone.ticketId, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).status).toBe(200);
    await at(gone, istAt(PAST + 1, 15));
  });
  afterAll(async () => { await k?.db.end(); await k?.app.close(); });

  it('iptal, kısmi iade ve gece siparişiyle toplam ve günler satış raporuyla aynıdır', async () => {
    const rep = await report({ from: BEFORE, to: TODAY });
    const s = await sales(BEFORE, TODAY);
    const net = rep.daily.map((d: Row) => [d.day, d.inAppSales - d.inAppRefunds]);
    expect(net).toEqual([[BEFORE, 10_000], [D, 20_000], [TODAY, -10_000]]);
    const salesDays = new Map(s.days.map((d: Row) => [d.day, d.net]));
    expect(net).toEqual(net.map(([d]: [string]) => [d, salesDays.get(d) ?? 0]));
    expect(rep.current).toMatchObject({ inAppOrders: 2, cancelledOrders: 1, inAppSales: 30_000, inAppRefunds: 10_000, inAppOrderTotal: 20_000, openOrders: 0 });
    expect(rep.current.inAppOrderTotal).toBe(s.businesses[0].net);
    expect(rep.daily.map((d: Row) => d.inAppOrders)).toEqual([1, 1, 0]);
    expect(rep).toMatchObject({ customRange: true, days: 3, fromDay: BEFORE, toDay: TODAY });
    // Önceki dönem hemen önceki günlerdir ve kendi sayısını taşır.
    const day = await report({ from: D, to: D });
    expect([day.current.inAppSales, day.previous.inAppSales, day.previous.payments]).toEqual([20_000, 10_000, 1]);
    // Eski istek biçimi aynı sayıları verir.
    expect((await report({ days: 7 })).current).toMatchObject({ inAppOrders: 2, inAppOrderTotal: 20_000 });
  });

  it('açık sipariş ayrı yazılır, birleştirilen adisyon bir kez sayılır', async () => {
    const [x, y] = [await order(1, m, 'CASHIER'), await order(2, m, 'CASHIER')];
    expect((await k.cmd(x.ticketId, { type: 'MERGE', targetTicketId: y.ticketId })).status).toBe(200);
    const { current } = await report({ from: TODAY, to: TODAY });
    expect(current).toMatchObject({ inAppOrders: 2, openOrders: 2, openOrderTotal: 30_000, inAppSales: 0, inAppRefunds: 10_000, inAppOrderTotal: 20_000 });
    expect((await k.cmd(y.ticketId, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).status).toBe(200);
    expect((await report({ from: TODAY, to: TODAY })).current).toMatchObject({ inAppOrders: 0, openOrders: 0, openOrderTotal: 0, cancelledOrders: 2 });
  });

  it('gün, hafta ve ay gruplarının toplamı dönem toplamına eşittir; 12 ay açılır, dosya iner', async () => {
    const ADD = ['newUsers', 'installs', 'notificationsSent', 'notificationsOpened', 'storyViews', 'inAppOrders', 'cancelledOrders', 'inAppSales', 'inAppRefunds', 'openOrders', 'openOrderTotal', 'inAppOrderTotal', 'giftsRedeemed', 'ratings', 'payments', 'paymentTotal', 'paymentRefunds', 'paymentRefundTotal'];
    const push = (endpoint: string, when: Date) => k.db.query(`INSERT INTO mobile_push_subscriptions (id, account_id, business_id, member_id, endpoint, p256dh, auth, created_at) VALUES ($1, $2, $3, $4, $5, 'x', 'x', $6)`, [randomUUID(), k.a.accountId, k.a.businessId, m.id, endpoint, utc(when)]);
    await push('https://a.test/' + randomUUID(), istAt(PAST + 40, 12));
    await push('https://a.test/' + randomUUID(), istAt(PAST + 1, 1));
    for (const group of ['day', 'week', 'month']) {
      const r = await report({ days: 365, group });
      expect([r.days, r.daily.length, r.group]).toEqual([365, 365, group]);
      for (const key of ADD) expect([key, r.groups.reduce((a: number, g: Row) => a + g[key], 0)]).toEqual([key, r.current[key]]);
      expect(r.current).toMatchObject({ installs: 2, newUsers: 2, activeMembers: 2 });
      expect(r.groups[0].from).toBe(r.fromDay);
      expect(r.groups.at(-1).to).toBe(r.toDay);
    }
    const file = (format: string) => k.a.api.get('/mobile-admin/reports/export').query({ ...k.q, from: BEFORE, to: TODAY, group: 'day', format });
    const csv = (await file('csv').set('Accept-Language', 'tr').expect(200)).text.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(';'));
    const col = csv[0].indexOf('Sipariş toplamı (TL)');
    expect(csv.slice(1).map((r) => [r[0], r[col]])).toEqual([[BEFORE, '100'], [D, '200'], [TODAY, '-100'], ['Toplam', '200']]);
    const xlsx = await file('xlsx').buffer(true).parse((res, cb) => { const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => cb(null, Buffer.concat(parts))); }).expect(200);
    expect(Object.keys(unzipSync(new Uint8Array(xlsx.body)))).toContain('xl/workbook.xml');
    const log = await k.rows(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id = 'mobile-app'`, k.a.accountId);
    expect(log).toHaveLength(2);
  });

  it('iki yıllık dönem açılır; yıl satırları dönem toplamını verir ve dosyaya da girer', async () => {
    const from = istDayAgo(PAST + 730);
    const old = istDayAgo(PAST + 500);
    await k.db.query('INSERT INTO mobile_activity_days (account_id, business_id, member_id, day) VALUES ($1, $2, $3, $4::date)', [k.a.accountId, k.a.businessId, m.id, old]);
    const q = { from, to: TODAY, group: 'year' };
    const r = await report(q);
    expect(r).toMatchObject({ days: 731, maxDays: 731, group: 'year', fromDay: from, toDay: TODAY });
    const years = [...new Set<string>(r.daily.map((d: Row) => d.day.slice(0, 4)))];
    expect(r.groups.map((g: Row) => g.key)).toEqual(years);
    expect([r.groups[0].from, r.groups.at(-1).to]).toEqual([from, TODAY]);
    for (const key of ['newUsers', 'installs', 'inAppOrders', 'inAppSales', 'inAppRefunds', 'inAppOrderTotal', 'payments', 'paymentTotal']) {
      expect([key, r.groups.reduce((a: number, g: Row) => a + g[key], 0)]).toEqual([key, r.current[key]]);
    }
    // Aynı yılda birkaç gün gelen üye o yılda bir kez sayılır.
    const byYear = new Map<string, Set<string>>();
    // Etkinlik takvim gününe yazılır: gece yarısı ile iş gününün dönüşü arasında koşan denemede bugünkü satır dönemin dışındadır.
    for (const x of await k.rows('SELECT member_id, day::text AS day FROM mobile_activity_days WHERE business_id = $1 AND day <= $2::date', k.a.businessId, TODAY)) byYear.set(x.day.slice(0, 4), (byYear.get(x.day.slice(0, 4)) ?? new Set()).add(x.member_id));
    expect(r.groups.map((g: Row) => [g.key, g.activeMembers])).toEqual(years.map((y) => [y, byYear.get(y)?.size ?? 0]));
    const csv = (await k.a.api.get('/mobile-admin/reports/export').query({ ...k.q, ...q, format: 'csv' }).set('Accept-Language', 'tr').expect(200)).text.trim().split('\r\n');
    expect(csv).toHaveLength(years.length + 2);
    await k.db.query('DELETE FROM mobile_activity_days WHERE business_id = $1 AND day = $2::date', [k.a.businessId, old]);
  });

  it('serbest tarihte ödeme, iade ve ilk satışı yapan personel şube gününde döner', async () => {
    await k.db.query(`UPDATE sales SET staff_name = 'Ayşe' WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)`, [night.ticketId]);
    await k.db.query(`UPDATE sales SET staff_name = 'Can', staff_membership_id = NULL WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)`, [partial.ticketId]);
    await k.db.query(`UPDATE sales SET staff_membership_id = NULL WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)`, [night.ticketId]);
    const r = await report({ from: BEFORE, to: TODAY });
    expect(r.payments).toEqual({ count: 2, total: 30_000, payers: 2, average: 15_000, refunds: 1, refundTotal: 10_000, net: 20_000, pendingRefunds: 0, pendingRefundTotal: 0 });
    expect(r.firstSaleStaff).toMatchObject({ total: 2, items: [{ staffName: 'Ayşe', count: 1 }, { staffName: 'Can', count: 1 }] });
    // Gece 02:00'deki sipariş ve ödeme önceki iş günündedir.
    const before = await report({ from: BEFORE, to: BEFORE });
    expect(before.payments).toMatchObject({ count: 1, total: 10_000, refunds: 0 });
    expect(before.firstSaleStaff).toMatchObject({ total: 1, items: [{ staffName: 'Ayşe', count: 1 }] });
    // İade satırı tutulmadan kapatılmış eski ödeme de iade sayılır.
    await k.db.query(`UPDATE mobile_payments SET status = 'REFUNDED', closed_at = $2 WHERE id = $1`, [night.paymentId, utc(istAt(PAST + 1, 14))]);
    expect((await report({ from: D, to: D })).payments).toMatchObject({ count: 1, refunds: 1, refundTotal: 10_000 });
    await k.db.query(`UPDATE mobile_payments SET status = 'PAID', closed_at = NULL WHERE id = $1`, [night.paymentId]);
  });

  it('ön ödemeli kartta yüklenen, harcanan ve duran para; bahşiş şube şube yazılır', async () => {
    expect((await report({ from: BEFORE, to: TODAY })).prepaid).toEqual({ loads: 0, loaded: 0, granted: 0, spent: 0, balance: 0, cards: 0 });
    await k.a.api.put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const groupId = (await k.a.api.post('/finance/gift-cards/groups').send({ businessId: k.q.businessId, name: 'Hediye' }).expect(201)).body.id;
    const { batchId } = (await k.a.api.post('/finance/gift-cards/cards/generate').send({ requestId: randomUUID(), groupId, count: 1, amount: 0 }).expect(201)).body;
    const card = (await k.a.api.get('/finance/gift-cards/cards').query({ ...k.q, batchId }).expect(200)).body.items[0].id;
    let balance = 0;
    const post = async (kind: string, amount: number, day: string) => k.db.query(`INSERT INTO pos_gift_card_entries (id, account_id, business_id, group_id, card_id, kind, amount, balance_after, by_name, business_date)
      SELECT gen_random_uuid(), account_id, business_id, group_id, id, $2, $3, $4, 'Kasa', $5::date FROM pos_gift_cards WHERE id = $1`, [card, kind, amount, (balance += amount), day]);
    await post('LOAD', 50_000, BEFORE);
    await post('LOAD', 20_000, D);
    await post('LOAD_BACK', -20_000, D);
    await post('GRANT', 5_000, D);
    await post('SPEND', -30_000, D);
    await post('RETURN', 10_000, TODAY);
    await k.db.query('UPDATE pos_gift_cards SET balance = $2 WHERE id = $1', [card, balance]);
    expect((await report({ from: BEFORE, to: TODAY })).prepaid).toEqual({ loads: 1, loaded: 50_000, granted: 5_000, spent: 20_000, balance: 35_000, cards: 1 });
    // Duran para bugünkü bakiyedir, döneme bağlı değildir.
    expect((await report({ from: D, to: D })).prepaid).toEqual({ loads: 0, loaded: 0, granted: 5_000, spent: 30_000, balance: 35_000, cards: 1 });

    await k.db.query('UPDATE pos_tickets SET tip_total = 1500 WHERE id = $1', [partial.ticketId]);
    await k.db.query('UPDATE pos_tickets SET tip_total = 700 WHERE id = $1', [night.ticketId]);
    const branch = (await k.db.query('SELECT name FROM branches WHERE id = $1', [k.a.branchId])).rows[0].name;
    expect((await report({ from: BEFORE, to: TODAY })).tips).toEqual({ total: 2_200, count: 2, branches: [{ branchId: k.a.branchId, name: branch, total: 2_200, count: 2 }] });
    expect((await report({ from: D, to: D })).tips).toMatchObject({ total: 1_500, count: 1 });
  });

  it('kart yüklemeleri ödeme yöntemine göre sayılır; geri alınan yükleme kendi yönteminden düşer, gruplar ve dosya aynı toplamı verir', async () => {
    const card = (await k.db.query('SELECT id FROM pos_gift_cards WHERE business_id = $1', [k.q.businessId])).rows[0].id;
    const post = (kind: string, amount: number, day: string, method: string) => k.db.query(`INSERT INTO pos_gift_card_entries (id, account_id, business_id, group_id, card_id, kind, method, amount, balance_after, by_name, business_date)
      SELECT gen_random_uuid(), account_id, business_id, group_id, id, $2, $3, $4, 0, 'Kasa', $5::date FROM pos_gift_cards WHERE id = $1`, [card, kind, method, amount, day]);
    await post('LOAD', 40_000, BEFORE, 'CARD');
    await post('LOAD', 10_000, D, 'CASH');
    await post('LOAD', 15_000, D, 'CASH');
    await post('LOAD_BACK', -15_000, D, 'CASH');
    const r = await report({ from: BEFORE, to: TODAY, group: 'day' });
    // Önceki denemenin yöntemi yazılmamış yüklemesi ayrı satırdadır, toplamdan kaybolmaz.
    expect(r.cardLoads.methods).toEqual([
      { method: null, label: 'Yöntemi yazılmamış', loads: 1, amount: 50_000 },
      { method: 'CARD', label: 'Kredi kartı', loads: 1, amount: 40_000 },
      { method: 'CASH', label: 'Nakit', loads: 1, amount: 10_000 },
    ]);
    expect(r.cardLoads.groups.map((g: Row) => [g.from, g.loads, g.amount])).toEqual([[BEFORE, 2, 90_000], [D, 1, 10_000], [TODAY, 0, 0]]);
    expect(r.cardLoads.groups[1].methods).toEqual([{ method: null, loads: 0, amount: 0 }, { method: 'CARD', loads: 0, amount: 0 }, { method: 'CASH', loads: 1, amount: 10_000 }]);
    expect(r.prepaid).toMatchObject({ loads: 3, loaded: 100_000 });
    for (const group of ['week', 'month', 'year']) {
      const g = (await report({ from: BEFORE, to: TODAY, group })).cardLoads.groups as Row[];
      expect([g.reduce((a, x) => a + x.loads, 0), g.reduce((a, x) => a + x.amount, 0)]).toEqual([3, 100_000]);
    }
    const csv = (await k.a.api.get('/mobile-admin/reports/export').query({ ...k.q, from: BEFORE, to: TODAY, group: 'day', format: 'csv' }).set('Accept-Language', 'tr').expect(200)).text.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(';'));
    const at = (name: string) => csv.slice(1).map((l) => l[csv[0].indexOf(name)]);
    expect(at('Kart yükleme sayısı: Nakit')).toEqual(['0', '1', '0', '1']);
    expect(at('Kart yükleme tutarı (TL): Kredi kartı')).toEqual(['400', '0', '0', '400']);
  });

  it('değerlendirme ortalaması dönemin bütün kayıtlarından, liste sayfalı ve fiş bağlantılıdır', async () => {
    const add = (stars: number, when: Date, kind = 'ORDER', ref = randomUUID()) => k.db.query('INSERT INTO mobile_ratings (id, account_id, business_id, member_id, kind, ref_id, branch_id, stars, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [randomUUID(), k.a.accountId, k.a.businessId, m.id, kind, ref, k.a.branchId, stars, utc(when)]);
    await k.db.query(`INSERT INTO mobile_ratings (id, account_id, business_id, member_id, kind, ref_id, stars, created_at)
      SELECT gen_random_uuid(), $1, $2, $3, 'ORDER', gen_random_uuid(), 5, $4::timestamp + g * interval '1 second' FROM generate_series(1, 210) g`, [k.a.accountId, k.a.businessId, m.id, utc(istAt(PAST + 3, 12))]);
    await add(1, istAt(20, 12));
    const [{ id, sale_id }] = await k.rows('SELECT o.id, t.sale_id FROM mobile_orders o JOIN pos_tickets t ON t.id = o.ticket_id WHERE t.id = $1', partial.ticketId);
    await add(2, istAt(PAST + 1, 0.5), 'ORDER', id);
    const get = async (q: object = {}) => (await k.a.api.get('/mobile-admin/ratings').query({ ...k.q, ...q }).expect(200)).body as Row;
    const all = await get();
    expect([all.count, all.items.length, all.total]).toEqual([212, 200, 212]);
    expect(all.average).toBeCloseTo((210 * 5 + 1 + 2) / 212, 10);
    expect(all.distribution).toEqual({ 1: 1, 2: 1, 3: 0, 4: 0, 5: 210 });
    expect(all.items[0].receipt).toMatchObject({ saleId: sale_id, ticketId: partial.ticketId, link: `/panel/fisler?fis=${sale_id}` });
    expect(all.items[1].receipt).toBeNull();
    // Ürün ve servis puanının ortalaması yalnız onu verenlerdendir; satırda alınan ürünler yazar.
    expect(all.parts).toEqual({ product: { average: null, count: 0 }, service: { average: null, count: 0 } });
    await k.db.query('UPDATE mobile_ratings SET product_stars = 1, service_stars = 5 WHERE ref_id = $1', [id]);
    await k.db.query(`UPDATE mobile_ratings SET product_stars = 4 WHERE stars = 1`);
    const parted = await get();
    expect(parted.parts).toEqual({ product: { average: 2.5, count: 2 }, service: { average: 5, count: 1 } });
    expect(parted.items[0]).toMatchObject({ productStars: 1, serviceStars: 5, products: expect.arrayContaining([expect.any(String)]) });
    expect(parted.items[1].products).toEqual([]);
    const month = await get({ from: istDayAgo(5), to: TODAY, page: 3, pageSize: 100 });
    expect(month).toMatchObject({ count: 211, page: 3, pageSize: 100, from: istDayAgo(5), to: TODAY });
    expect(month.items).toHaveLength(11);
    const low = await get({ maxStars: 2 });
    expect([low.count, low.total, low.items.length]).toEqual([212, 2, 2]);
    expect((await get({ from: D, to: D })).count).toBe(1);
    await k.a.api.get('/mobile-admin/ratings').query({ ...k.q, branchId: k.b.branchId }).expect(404);

    // Memnun kalmayanların tekrar eden konuları; beş yıldızlı yorum sayılmaz, konuya göre süzülen liste sayıyla tutar.
    expect(all.topics).toBeNull();
    for (const [stars, comment] of [[3, 'Çok bekledik'], [1, 'sipariş gecikti'], [2, 'çorba soğuktu, servis yavaş'], [5, 'hiç bekletmediniz']] as const) {
      await k.db.query(`INSERT INTO mobile_ratings (id, account_id, business_id, member_id, kind, ref_id, stars, comment, created_at) VALUES (gen_random_uuid(), $1, $2, $3, 'ORDER', gen_random_uuid(), $4, $5, $6)`, [k.a.accountId, k.a.businessId, m.id, stars, comment, utc(istAt(PAST + 4, 12))]);
    }
    const day = { from: istDayAgo(PAST + 4), to: istDayAgo(PAST + 4) };
    const waits = await get({ ...day, topic: 'WAIT' });
    expect(waits).toMatchObject({ count: 4, total: 3, topics: { comments: 3, topics: [{ key: 'WAIT', count: 3 }] } });
    expect(waits.items.map((r: Row) => r.comment).sort()).toEqual(['sipariş gecikti', 'Çok bekledik', 'çorba soğuktu, servis yavaş'].sort());
    expect(await get({ ...day, topic: 'WAIT', maxStars: 2 })).toMatchObject({ count: 4, total: 2 });
    expect((await get({ ...day, topic: 'WAIT', page: 2, pageSize: 2 })).items).toHaveLength(1);
    await k.a.api.get('/mobile-admin/ratings').query({ ...k.q, topic: 'X' }).expect(400);
    await k.db.query(`DELETE FROM mobile_ratings WHERE created_at = $1`, [utc(istAt(PAST + 4, 12))]);
  });

  it('düşük puanlı fişlerde öne çıkan ürün, saat ve bekleme bulunur; az puanda neden yazılmaz', async () => {
    const DAY40 = istDayAgo(PAST + 40);
    const causes = async (q: object = { from: DAY40, to: DAY40 }) => (await k.a.api.get('/mobile-admin/ratings/causes').query({ ...k.q, ...q }).expect(200)).body as Row;
    const [src] = await k.rows('SELECT t.sale_id, l.menu_item_id FROM pos_tickets t JOIN pos_ticket_lines l ON l.ticket_id = t.id WHERE t.id = $1 LIMIT 1', partial.ticketId);
    const copy = (table: string, from: string, over: object, where = 'id') => k.db.query(`INSERT INTO ${table} SELECT (jsonb_populate_record(x, $2::jsonb)).* FROM ${table} x WHERE ${where} = $1 LIMIT 1`, [from, JSON.stringify(over)]);
    const other = randomUUID();
    await copy('pos_menu_items', src.menu_item_id, { id: other, name: 'Çorba', product_key: 'corba', code: null, barcode: null });
    /** Puanlanmış fiş: satış, adisyon, tek kalem ve mutfak kaydı. */
    const visit = async (stars: number, item: string, name: string, hour: number, wait: number) => {
      const opened = istAt(PAST + 40, hour), plus = (min: number) => utc(new Date(+opened + min * 60_000)), sale = randomUUID(), ticket = randomUUID();
      await copy('sales', src.sale_id, { id: sale, external_id: sale, sold_at: plus(60) });
      await copy('pos_tickets', partial.ticketId, { id: ticket, sale_id: sale, number: 9000 + Math.floor(Math.random() * 1e6), opened_at: plus(0), closed_at: plus(60), open_op_id: null });
      await copy('pos_ticket_lines', partial.ticketId, { id: randomUUID(), ticket_id: ticket, menu_item_id: item, name }, 'ticket_id');
      await copy('pos_kitchen_items', partial.ticketId, { id: randomUUID(), ticket_id: ticket, sent_at: plus(1), ready_at: plus(1 + wait), served_at: null, voided_at: null }, 'ticket_id');
      await k.db.query(`INSERT INTO mobile_ratings (id, account_id, business_id, member_id, kind, ref_id, branch_id, stars, created_at) VALUES ($1, $2, $3, $4, 'VISIT', $5, $6, $7, $8)`, [randomUUID(), k.a.accountId, k.a.businessId, m.id, sale, k.a.branchId, stars, plus(90)]);
    };
    for (let i = 0; i < 2; i++) await visit(1, src.menu_item_id, 'Köfte', 21, 35);
    for (let i = 0; i < 7; i++) await visit(5, other, 'Çorba', 13, 10);
    expect(await causes()).toEqual({ days: null, lowScores: null });
    for (let i = 0; i < 3; i++) await visit(2, src.menu_item_id, 'Köfte', 21, 35);
    const found = { bills: 12, low: 5, products: [{ itemId: src.menu_item_id, name: 'Köfte', bills: 5, low: 5 }], hours: [{ from: 21, to: 24, bills: 5, low: 5 }], wait: { low: 35, others: 10 } };
    expect(await causes()).toEqual({ days: null, lowScores: found });
    // İptal edilen siparişin hazırlanmamış ürünü düşük puanlı sayılmaz.
    const [{ id: gone }] = await k.rows("SELECT t.id FROM pos_tickets t JOIN mobile_ratings r ON r.ref_id = t.sale_id WHERE r.stars = 1 AND r.created_at < $1 AND t.number >= 9000 LIMIT 1", utc(istAt(PAST + 39, 1)));
    await k.db.query("UPDATE pos_tickets SET status = 'CANCELLED' WHERE id = $1", [gone]);
    expect((await causes()).lowScores).toMatchObject({ bills: 11, low: 4 });
    await k.db.query("UPDATE pos_tickets SET status = 'PAID' WHERE id = $1", [gone]);
    // Dönem seçilmezse son 90 gün; başka günlerin puanı o güne karışmaz.
    expect(await causes({})).toMatchObject({ days: 90, lowScores: { low: expect.any(Number), products: [{ itemId: src.menu_item_id }] } });
    expect((await causes({ from: TODAY, to: TODAY })).lowScores).toBeNull();
    expect((await k.a.api.get('/mobile-admin/ratings').query(k.q).expect(200)).body.causes).toBe(true);
    await k.a.api.get('/mobile-admin/ratings/causes').query({ ...k.q, branchId: k.b.branchId }).expect(404);
  });

  it('başka işletme, yetkisiz rol ve geçersiz aralık reddedilir; başka işletmenin sayısı karışmaz', async () => {
    const paths = ['/mobile-admin/reports', '/mobile-admin/reports/export', '/mobile-admin/ratings', '/mobile-admin/ratings/causes'];
    const roleId = (await k.a.api.get('/roles').expect(200)).body.find((r: Row) => r.name === 'Personel').id;
    expect(roleId).toBeDefined();
    const staff = await k.a.kit.invite('Personel', [{ branchId: k.a.branchId }], 'Yetkisiz');
    const other = await signup(k.app);
    for (const path of paths) {
      await k.b.api.get(path).query(k.q).expect(404);
      await k.a.kit.api({ ...k.a.owner, token: staff.token }).get(path).query(k.q).expect(403);
      await k.a.kit.api(other).get(path).query(k.q).expect((r) => expect([403, 404]).toContain(r.status));
    }
    for (const q of [{ from: TODAY, to: BEFORE }, { from: '2024-01-01', to: '2026-01-01' }, { days: 14 }, { group: 'quarter' }, { from: 'dün' }]) await k.a.api.get(paths[0]).query({ ...k.q, ...q }).expect(400);
    const b = (await k.b.api.get(paths[0]).query({ businessId: k.b.businessId, days: 30 }).expect(200)).body as Row;
    expect(b.current).toMatchObject({ inAppOrders: 0, inAppSales: 0, payments: 0, activeMembers: 0, ratings: 0 });
  });
});
