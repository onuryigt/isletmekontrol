/**
 * Kapanmış satışı bulma: önceki adisyonlarda ve panelin gün defterinde tutar
 * aralığı, bölünmüş, birleştirilmiş, servis ücretli, indirimli ve iadeli
 * süzgeçleri; ayrıntıda kalemi kimin, ne zaman, kaçıncı siparişte girdiği;
 * şube ve yetki sınırı; 100 bin kapanmış adisyonda sorgu planı ve süre.
 */
import { randomUUID } from 'node:crypto';

import { Prisma } from '@prisma/client';

import { PrismaService } from '../src/db/prisma.service';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';
import { signup } from './helpers';

jest.setTimeout(240_000);

type Ticket = { id: string; version: number; total: number; lines: { id: string }[] };

describe('Kapanmış satışı bulma', () => {
  let k: Pos5;
  const made: Record<string, Ticket> = {};
  const cmd = (...a: Parameters<Pos5['kit']['cmd']>) => k.kit.cmd(...a);
  const pay = async (t: Ticket, extra: object = {}): Promise<Ticket> => (await cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id, ...extra })).ticket;
  const range = { from: istDay(1), to: istDay() };
  const history = async (q: object = {}, status = 200) => (await k.M().get('/pos/receipts').query({ ...range, pageSize: 50, ...q }).expect(status)).body;
  const names = (rows: { id: string }[]) => rows.map(r => Object.keys(made).find(n => made[n].id === r.id)).sort();
  const book = async (slug: string, q: object = {}) => (await k.kit.api(k.A).get('/sales-reports/' + slug).query({ ...(slug === 'ledger' ? range : { day: istDay() }), ...q }).expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Bulmalı Lokanta');
    await k.kit.api(k.A).put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    const { cay, kebap, tatli } = k.items;
    const open = (items: [string, number][]) => k.ticketWith(k.M(), items);
    // 300,00 tek ödeme.
    made.tam = await pay(await open([[kebap, 1]]));
    // 400,00: 300,00 + 100,00.
    let t = await open([[kebap, 1], [tatli, 1]]);
    t = await pay(t, { mode: 'AMOUNT', amount: 30_000, tendered: 30_000 });
    made.parcali = await pay(t);
    // Kişiye bölünmüş 100,00.
    t = (await cmd(k.M(), await open([[tatli, 1]]), { type: 'SET_SPLIT', split: { mode: 'EQUAL', parts: 2 } })).ticket;
    t = await pay(t, { mode: 'SPLIT' });
    made.bolunmus = await pay(t, { mode: 'SPLIT' });
    // Birleştirilmiş: 20,00 + 100,00.
    const target = await open([[tatli, 1]]);
    const source = await open([[cay, 1]]);
    await cmd(k.M(), source, { type: 'MERGE', targetTicketId: target.id });
    made.birlesik = await pay((await k.M().get('/pos/tickets/' + target.id).expect(200)).body);
    // Servis ücretli ve indirimli: 300,00 + %10, 10,00 indirim.
    t = (await cmd(k.M(), await open([[kebap, 1]]), { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' })).ticket;
    made.servisli = await pay((await cmd(k.M(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 1_000, reason: 'Sadık müşteri' })).ticket);
    made.indirimli = await pay((await cmd(k.M(), await open([[cay, 3]]), { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 1_000, reason: 'Sadık müşteri' })).ticket);
    // İndirimli, sonra iade edilmiş.
    t = (await cmd(k.M(), await open([[cay, 4]]), { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 1_000, reason: 'Sadık müşteri' })).ticket;
    made.iadeli = (await cmd(k.M(), await pay(t), { type: 'REFUND', reason: 'Ürün hatalı' })).ticket;
  });
  afterAll(async () => k?.close());

  it('tutar: toplamı ya da tek bir ödemesi eşleşen adisyonlar gelir; silinmiş ödeme sayılmaz', async () => {
    const exact = await history({ amountMin: 30_000, amountMax: 30_000 });
    expect(names(exact.rows)).toEqual(['parcali', 'tam']);
    expect(exact).toMatchObject({ total: 2, summary: { paidCount: 2, total: 70_000 } });
    expect(names((await history({ amountMin: 35_000 })).rows)).toEqual(['parcali']);
    expect(names((await history({ amountMax: 5_000 })).rows)).toEqual(['bolunmus', 'indirimli']);
    expect(names((await history({ amountMin: 5_000, amountMax: 7_000 })).rows)).toEqual(['bolunmus', 'indirimli', 'iadeli'].sort());
    await history({ amountMin: 'on' }, 400);
    await history({ amountMin: -1 }, 400);
    await history({ amountMin: 12.5 }, 400);

    // Nakit ödeme karta çevrilir gibi: silinen ödeme satırı aramada görünmez.
    await k.db.query(`UPDATE pos_ticket_payments SET status = 'VOIDED' WHERE ticket_id = $1 AND amount = 30000`, [made.parcali.id]);
    expect(names((await history({ amountMin: 30_000, amountMax: 30_000 })).rows)).toEqual(['tam']);
    await k.db.query(`UPDATE pos_ticket_payments SET status = 'SUCCESS' WHERE ticket_id = $1 AND amount = 30000`, [made.parcali.id]);
  });

  it('işaret süzgeçleri birlikte çalışır; sayfa sayısı ve toplamlar süzgece uyar', async () => {
    const find = async (q: object) => names((await history(q)).rows);
    expect(await find({ split: 'yes' })).toEqual(['bolunmus']);
    expect(await find({ merged: 'yes' })).toEqual(['birlesik']);
    expect(await find({ service: 'yes' })).toEqual(['servisli']);
    expect(await find({ discount: 'yes' })).toEqual(['iadeli', 'indirimli', 'servisli']);
    expect(await find({ refunded: 'yes' })).toEqual(['iadeli']);
    expect(await find({ discount: 'yes', service: 'yes' })).toEqual(['servisli']);
    expect(await find({ discount: 'yes', refunded: 'yes', amountMin: 7_000, amountMax: 7_000 })).toEqual(['iadeli']);
    expect(await find({ split: 'yes', merged: 'yes' })).toEqual([]);
    // Personel ve çevrimdışı koşulları da korunur.
    expect(await find({ discount: 'yes', staff: k.cashier.membershipId, offline: 'exclude' })).toEqual([]);
    expect(await find({ discount: 'yes', staff: k.manager.membershipId, amountMax: 5_000 })).toEqual(['indirimli']);
    expect(await find({ discount: 'yes', offline: 'only' })).toEqual([]);
    // Ödeme yöntemi, çevrimdışı ve tutar aynı ödemelere bakar; biri ötekini düşürmez.
    expect(await find({ method: k.methods.card.id, offline: 'exclude' })).toEqual([]);
    expect(await find({ method: k.methods.cash.id, offline: 'exclude', split: 'yes' })).toEqual(['bolunmus']);

    const total = made.servisli.total + made.indirimli.total + made.iadeli.total;
    const first = await history({ discount: 'yes', page: 1, pageSize: 5 });
    expect(first).toMatchObject({ total: 3, pages: 1, summary: { paidCount: 3, total, refundedTotal: 7_000, netTotal: total - 7_000 } });
    await history({ split: 'no' }, 400);

    // Kalemin kendi kampanya indirimi de indirimdir.
    await k.db.query(`UPDATE pos_ticket_lines SET promo_discount = 100 WHERE ticket_id = $1`, [made.tam.id]);
    expect(await find({ discount: 'yes', amountMin: 30_000, amountMax: 30_000 })).toEqual(['tam']);
    await k.db.query(`UPDATE pos_ticket_lines SET promo_discount = 0 WHERE ticket_id = $1`, [made.tam.id]);
  });

  it('ayrıntı: kalemi kim, saat kaçta, kaçıncı siparişte girdi; kesintide girilende cihaz saati', async () => {
    let t = await k.ticketWith(k.W(), [[k.items.cay, 1], [k.items.tatli, 1]]);
    t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    t = (await cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.kebap })).ticket;
    t = (await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    const removed = t.lines[1].id;
    t = (await k.M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    t = (await cmd(k.M(), t, { type: 'VOID_LINE', lineId: removed, reason: 'Yanlış giriş' })).ticket;
    await pay(t);
    const d = (await k.M().get('/pos/receipts/' + t.id).expect(200)).body;
    const of = (id: string) => d.entries.find((e: { lineId: string }) => e.lineId === id);
    expect(d.ticket.lines).toHaveLength(2);
    expect(of(d.ticket.lines[0].id)).toMatchObject({ byName: 'Ali Kasa', round: 1, deviceTime: false });
    expect(of(d.ticket.lines[1].id)).toMatchObject({ byName: 'Mine Müdür', round: 2, deviceTime: false });
    expect(of(removed)).toMatchObject({ byName: 'Ali Kasa', round: 1 });
    expect(Math.abs(Date.now() - Date.parse(of(d.ticket.lines[0].id).at))).toBeLessThan(60_000);

    const id = randomUUID(), at = new Date(Date.now() - 20 * 60_000).toISOString();
    const op = (version: number, body: object) => ({ kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version, offline: true, clientAt: at, ...body } });
    await k.M().post('/pos/replay').send({ ops: [{ kind: 'OPEN', body: { clientOpId: randomUUID(), id, offline: true, clientAt: at, tempNumber: 1 } }, op(1, { type: 'ADD_ITEM', menuItemId: k.items.cay }),
      op(2, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 2_000, tendered: 2_000, expectedRemaining: 2_000 })] }).expect(200);
    const off = (await k.M().get('/pos/receipts/' + id).expect(200)).body;
    expect(off.entries).toEqual([{ lineId: off.ticket.lines[0].id, byName: 'Mine Müdür', at, round: 1, deviceTime: true }]);
  });

  it('panelin gün defterinde aynı süzgeçler; toplamlar kasayla aynı', async () => {
    const totals = async (q: object) => (await book('ledger', q)).totals;
    for (const q of [{ split: 'yes' }, { merged: 'yes' }, { service: 'yes' }, { discount: 'yes' }, { refunded: 'yes' }, { discount: 'yes', refunded: 'yes' }, { amountMin: 30_000, amountMax: 30_000 }]) {
      const till = (await history(q)).summary;
      expect({ q, ...(await totals(q)) }).toMatchObject({ q, receipts: till.paidCount, gross: till.total, net: till.netTotal ?? till.total });
    }
    const day = await book('ledger-day', { amountMin: 30_000, amountMax: 30_000 });
    expect(day.count).toBe(2);
    expect(day.rows.map((r: { total: number }) => r.total).sort()).toEqual([30_000, 40_000]);
    // Sayfa, süzülmüş sayıyı ve toplamı korur.
    const page = await book('ledger-day', { discount: 'yes', limit: 1 });
    expect(page.rows).toHaveLength(1);
    expect(page.count).toBe(4); // üç satış ve bir iade
    // Süzgeçsiz defter değişmez; katalog süzgeçleri bildirir.
    const all = (await history()).summary;
    expect((await book('ledger')).totals).toMatchObject({ gross: all.total, net: all.netTotal });
    const catalog = (await k.kit.api(k.A).get('/sales-reports').expect(200)).body as { slug: string; filters: string[] }[];
    for (const slug of ['ledger', 'ledger-day']) expect(catalog.find(c => c.slug === slug)?.filters).toEqual(expect.arrayContaining(['amount', 'marks']));
    // Dışa aktarma aynı süzgeci kullanır.
    const csv = (await k.kit.api(k.A).get('/sales-reports/ledger-day/export').query({ day: istDay(), split: 'yes', format: 'csv' }).expect(200)).text;
    expect(csv).toContain(';100;0;Nakit, Nakit;');
    expect(csv.trim().split('\n')).toHaveLength(2);
  });

  it('kısmi iade: iade fişi yalnız satışı süzgece uyunca gelir; defterin neti kasayla aynı kalır', async () => {
    // 440,00 satışın 300,00'lük kalemi iade edilir: 300,00 araması iade fişini tek başına getirmez.
    let t = await k.ticketWith(k.M(), [[k.items.kebap, 1], [k.items.cay, 7]]);
    t = await pay(t);
    const part = (await cmd(k.M(), t, { type: 'REFUND', reason: 'Ürün hatalı', lines: [{ lineId: t.lines[0].id, quantity: 1 }] })).ticket;
    expect(part).toMatchObject({ total: 44_000, refundedTotal: 30_000 });
    for (const q of [{ amountMin: 30_000, amountMax: 30_000 }, { amountMin: 44_000, amountMax: 44_000 }, { amountMin: 40_001 }, { refunded: 'yes' }, { refunded: 'yes', amountMax: 30_000 }]) {
      const till = (await history(q)).summary;
      expect({ q, ...(await book('ledger', q)).totals }).toMatchObject({ q, receipts: till.paidCount, gross: till.total, net: till.netTotal ?? till.total });
    }
    expect((await book('ledger-day', { amountMin: 44_000, amountMax: 44_000 })).rows.map((r: { total: number }) => r.total).sort()).toEqual([-30_000, 44_000]);
  });

  it('geri alınan birleştirme, yeniden açılan adisyon, kaleme indirim ve ürün seçerek ödeme', async () => {
    const both = async (q: object, id: string) => {
      const till = await history(q), rows = (await book('ledger-day', { ...q, limit: 200 })).rows as { receipt: string }[];
      const row = till.rows.find((r: { id: string }) => r.id === id);
      return [!!row, rows.some(r => r.receipt === String((made[id] as unknown as { number: number }).number))];
    };
    const keep = (t: Ticket) => { made[t.id] = t; return t.id; };
    const target = await k.ticketWith(k.M(), [[k.items.tatli, 1]]), source = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await cmd(k.M(), source, { type: 'MERGE', targetTicketId: target.id });
    const merged = (await k.M().get('/pos/tickets/' + target.id).expect(200)).body;
    const undone = keep(await pay((await cmd(k.M(), merged, { type: 'UNDO_MERGE', targetTicketId: source.id })).ticket));
    expect(await both({}, undone)).toEqual([true, true]);
    expect(await both({ merged: 'yes' }, undone)).toEqual([false, false]);

    let t = await k.ticketWith(k.M(), [[k.items.cay, 2], [k.items.tatli, 1]]);
    t = (await cmd(k.M(), t, { type: 'DISCOUNT', lineId: t.lines[0].id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    t = await pay(t, { mode: 'ITEMS', lines: [{ lineId: t.lines[1].id, quantity: 1 }] });
    const id = keep(await pay(t));
    for (const q of [{ discount: 'yes' }, { split: 'yes' }, { split: 'yes', discount: 'yes', amountMin: 10_000, amountMax: 10_000 }]) expect({ q, r: await both(q, id) }).toEqual({ q, r: [true, true] });

    // Yeniden açılıp başka yolla ödenince eski ödeme sayılmaz.
    t = (await cmd(k.M(), made[id], { type: 'REOPEN', reason: 'Ödeme düzeltme' })).ticket;
    expect((await both({}, id))[0]).toBe(false);
    for (const p of (t as unknown as { payments: { id: string; status: string }[] }).payments.filter(x => x.status === 'SUCCESS')) t = (await cmd(k.M(), t, { type: 'PAYMENT_VOID', paymentId: p.id, reason: 'Yanlış yöntem' })).ticket;
    keep(await pay(t));
    expect(await both({ split: 'yes' }, id)).toEqual([false, false]);
    expect(await both({ amountMin: 10_000, amountMax: 10_000 }, id)).toEqual([false, false]);
    expect(await both({ discount: 'yes', amountMin: 13_600, amountMax: 13_600 }, id)).toEqual([true, true]);
  });

  it('başka şube, başka hesap ve yetkisiz kişi hiçbir kayıt ya da tutar alamaz', async () => {
    const q = { ...range, amountMin: 30_000, amountMax: 30_000 };
    const second = (await k.kit.api(k.A).post('/branches').send({ businessId: k.A.businessId, name: 'İkinci' }).expect(201)).body.id;
    const other = await k.kit.pairedTerminal(k.A, second, 'İkinci kasa');
    const staff = await k.kit.invite('Personel', [{ branchId: second }], 'Uzak Görevli');
    await k.kit.api(k.A).put(`/pos/staff/${staff.membershipId}/pin`).send({ pin: '5172' }).expect(200);
    const far = k.kit.terminal(other.deviceToken, await k.kit.login(other.deviceToken, staff.membershipId, '5172'));
    for (const extra of [{}, { merged: 'yes' }, { split: 'yes' }]) {
      expect((await far.get('/pos/receipts').query({ ...q, ...extra }).expect(200)).body).toMatchObject({ total: 0, rows: [], summary: { paidCount: 0, total: 0, paidTotal: 0 } });
    }
    await far.get('/pos/receipts/' + made.tam.id).expect(404);
    const locked = await k.kit.terminal(k.deviceToken).get('/pos/receipts').query(q).expect(401);
    expect(JSON.stringify(locked.body)).not.toContain('summary');
    // Panel: satış yetkisi olmayan 403, başka hesap 404.
    for (const slug of ['ledger', 'ledger-day']) {
      await k.kit.api(k.cashier).get('/sales-reports/' + slug).query({ ...q, day: istDay() }).expect(403);
    }
    const B = await signup(k.app, 'Başka Hesap');
    await k.kit.api(B, B).get('/sales-reports/ledger').query({ ...q, branchId: k.A.branchId }).expect(404);
    expect((await k.kit.api(B, B).get('/sales-reports/ledger').query(q).expect(200)).body.rows).toEqual([]);
  });

  it('100 bin kapanmış adisyonda dizin kullanılır, ilk sayfa ve tutar araması hızlıdır', async () => {
    const { accountId, businessId, branchId } = k.A;
    await k.db.query('SET session_replication_role = replica');
    await k.db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, status, opened_by_name, opened_at, closed_at, business_date, total, paid_total, updated_at)
      SELECT gen_random_uuid(), $1, $2, $3, 1000 + g, 'PAID', 'Görevli', x.at, x.at, x.at::date, 5000 + g % 90000, 5000 + g % 90000, x.at
      FROM generate_series(1, 100000) g CROSS JOIN LATERAL (SELECT now()::timestamp - interval '2 days' - g * interval '4 minutes' AS at) x`, [accountId, businessId, branchId]);
    await k.db.query(`INSERT INTO pos_ticket_payments (id, account_id, ticket_id, name, kind, amount, status, taken_by_name, created_at)
      SELECT gen_random_uuid(), account_id, id, 'Nakit', 'CASH', total, 'SUCCESS', 'Görevli', closed_at FROM pos_tickets WHERE branch_id = $1 AND number > 1000`, [branchId]);
    await k.db.query('SET session_replication_role = DEFAULT');
    await k.db.query('ANALYZE pos_tickets');
    await k.db.query('ANALYZE pos_ticket_payments');

    const now = new Date();
    const plan = JSON.stringify(await k.app.get(PrismaService).run({ accountId }, tx => tx.$queryRaw(Prisma.sql`EXPLAIN (FORMAT JSON)
      SELECT id FROM pos_tickets WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid AND status IN ('PAID', 'CANCELLED')
        AND closed_at >= ${new Date(now.getTime() - 92 * 86_400_000)}::timestamptz AT TIME ZONE 'UTC' AND closed_at < ${now}::timestamptz AT TIME ZONE 'UTC' ORDER BY closed_at DESC, number DESC LIMIT 20`)));
    expect(plan).toContain('pos_tickets_branch_id_closed_at_number_idx');
    expect(plan).not.toContain('"Seq Scan"');
    expect(plan).not.toContain('"Node Type":"Sort"');

    const wide = { from: istDay(91), to: istDay() };
    await history(wide); // bağlantı ısınır
    const timed = async (q: object) => {
      const start = performance.now();
      const body = await history({ ...wide, pageSize: 20, ...q });
      return { body, ms: performance.now() - start };
    };
    const scans = async () => Number((await k.db.query(`SELECT idx_scan FROM pg_stat_user_indexes WHERE indexrelname = 'pos_tickets_branch_id_closed_at_number_idx'`)).rows[0].idx_scan);
    const before = await scans();
    const page = await timed({});
    // Uçun kendi sorgusu da bu dizini okur (sayaç bağlantı boşalınca yazılır).
    let after = before;
    for (let i = 0; i < 40 && after <= before; i++) {
      await new Promise(r => setTimeout(r, 250));
      after = await scans();
    }
    expect(after).toBeGreaterThan(before);
    expect(page.body.rows).toHaveLength(20);
    expect(page.body.total).toBeGreaterThan(30_000);
    if (process.env.SURE_YAZ) process.stderr.write('ilk sayfa ' + Math.round(page.ms) + ' ms\n');
    expect(page.ms).toBeLessThan(1_500);
    for (const q of [{ amountMin: 25_000, amountMax: 25_000 }, { merged: 'yes' }, { split: 'yes' }, { discount: 'yes' }, { refunded: 'yes' }]) {
      const r = await timed(q);
      expect(r.body.total).toBeGreaterThan(0);
      if (process.env.SURE_YAZ) process.stderr.write(JSON.stringify(q) + ' ' + Math.round(r.ms) + ' ms\n');
      expect(r.ms).toBeLessThan(3_000);
    }
  });
});
