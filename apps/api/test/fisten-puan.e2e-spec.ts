/** Kartını göstermeyi unutan müşteri, dijital fişinden o adisyonun puanını alır: süre, tek kullanım, günlük sınır, iade. */
import request from 'supertest';

import { receiptTrackingUrl } from '../src/pos/qr/receipt-tracking';
import { tillKit, type Till } from './pos-kasa-gun-kit';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('fişten puan', () => {
  let k: Pos5;
  let appToken: string;
  let n = 0;
  const http = () => request(k.app.getHttpServer());
  const link = (ticketId: string) => receiptTrackingUrl({ accountId: k.A.accountId, branchId: k.A.branchId, ticketId }, Date.now(), 'receipt').split('#')[1];
  const receipt = async (ticketId: string) => (await http().post('/pos/qr/receipt').send({ token: link(ticketId) }).expect(200)).body;
  const join = async () => (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: `Üye ${++n}`, consent: true }).expect(201)).body as { code: string; session: string };
  const claim = (session: string, token: string) => http().post('/mobile-app/receipt-claim').set('x-member-session', session).send({ token });
  const me = async (session: string) => (await http().get('/mobile-app/me').set('x-member-session', session).expect(200)).body.member;
  const open = (qty = 1) => k.ticketWith(k.M(), [[k.items.kebap, qty]]);
  const pay = async (t: any) => (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  const paid = async (qty = 1) => pay(await open(qty));
  const setting = (receiptClaim: boolean) => k.kit.api(k.A).put('/pos-admin/loyalty/control/receipt-claim').send({ businessId: k.A.businessId, receiptClaim });

  beforeAll(async () => {
    k = await pos5Setup('Fiş Puan Kafe');
    await k.kit.api(k.A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await k.kit.api(k.A).put('/loyalty/program').send({ businessId: k.A.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    appToken = (await k.kit.api(k.A).get('/mobile-admin').query({ businessId: k.A.businessId }).expect(200)).body.appToken;
  });
  afterAll(async () => k?.close());

  it('ayar kapalı gelir: fişte düğme yoktur, istek puan yazmaz', async () => {
    const t = await paid();
    expect((await receipt(t.id)).claim).toBeNull();
    const m = await join();
    await claim(m.session, link(t.id)).expect(409);
    expect((await me(m.session)).balance).toBe(0);
  });

  it('açılınca fişin puanı karta bir kez yazılır; satışın müşterisi de o üyedir', async () => {
    await setting(true).expect(200);
    expect((await k.kit.api(k.A).get('/pos-admin/loyalty/control/insights').query({ businessId: k.A.businessId }).expect(200)).body.receiptClaim).toBe(true);
    const t = await paid(2);
    expect((await receipt(t.id)).claim).toEqual({ appToken });
    const m = await join();
    expect((await claim(m.session, link(t.id)).expect(200)).body).toEqual({ points: 3_000, balance: 3_000 });
    // Bağlantı koparsa yeniden denenir: ikinci puan yazılmaz.
    expect((await claim(m.session, link(t.id)).expect(200)).body).toEqual({ points: 3_000, balance: 3_000 });
    expect(await me(m.session)).toMatchObject({ balance: 3_000, visitCount: 1 });
    expect((await k.db.query(`SELECT t.total, t.customer_ref, s.customer_ref AS sale_ref, s.total AS sale_total FROM pos_tickets t JOIN sales s ON s.id = t.sale_id WHERE t.id = $1`, [t.id])).rows[0])
      .toEqual({ total: 60_000, customer_ref: `c:${m.code}`, sale_ref: `c:${m.code}`, sale_total: 60_000 });
    // Alınan fişte düğme kalmaz; fişi bulan başkası da alamaz.
    expect((await receipt(t.id)).claim).toBeNull();
    const other = await join();
    await claim(other.session, link(t.id)).expect(409);
    expect((await me(other.session)).balance).toBe(0);
  });

  it('aynı fişi aynı anda isteyen iki kişiden yalnız biri alır', async () => {
    const t = await paid();
    const two = [await join(), await join()];
    const res = await Promise.all(two.map((m) => claim(m.session, link(t.id))));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const balances = await Promise.all(two.map(async (m) => (await me(m.session)).balance));
    expect(balances.sort()).toEqual([0, 1_500]);
  });

  it('bir üye bir günde bir fişin puanını alır: aynı anda iki fiş de sınırı geçmez', async () => {
    const [x, y] = [await paid(), await paid()];
    const m = await join();
    const res = await Promise.all([claim(m.session, link(x.id)), claim(m.session, link(y.id))]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await me(m.session)).balance).toBe(1_500);
  });

  it('ödenmemiş, iade edilmiş, müşterisi olan ve iki günden eski fiş puan vermez', async () => {
    const m = await join();
    const unpaid = await open();
    expect((await receipt(unpaid.id)).claim).toBeNull();
    await claim(m.session, link(unpaid.id)).expect(409);

    const old = await paid();
    await k.db.query(`UPDATE pos_tickets SET closed_at = now() - interval '49 hours' WHERE id = $1`, [old.id]);
    expect((await receipt(old.id)).claim).toBeNull();
    await claim(m.session, link(old.id)).expect(409);

    const refunded = await paid();
    await k.db.query(`UPDATE pos_tickets SET refunded_total = 100 WHERE id = $1`, [refunded.id]);
    expect((await receipt(refunded.id)).claim).toBeNull();
    await claim(m.session, link(refunded.id)).expect(409);

    const t = await open();
    const owned = await pay((await k.kit.cmd(k.M(), t, { type: 'SET_CUSTOMER', customer: '05321112233' })).ticket);
    expect((await receipt(owned.id)).claim).toBeNull();
    await claim(m.session, link(owned.id)).expect(409);
    expect((await me(m.session)).balance).toBe(0);
  });

  it('sonradan iade edilirse alınan puan geri alınır', async () => {
    const t = await paid();
    const m = await join();
    await claim(m.session, link(t.id)).expect(200);
    // Puan yazılınca adisyonun sürümü arttı: güncel hâli çakışma yanıtından alınır.
    const fresh = (await k.kit.cmd(k.M(), t, { type: 'SET_TICKET_NOTE', ticketNote: '-' }, 409)).ticket ?? t;
    await k.kit.cmd(k.M(), fresh, { type: 'REFUND', reason: 'Müşteri iade etti' });
    expect((await me(m.session)).balance).toBe(0);
  });

  it('silinen satış son ziyaret sayılmaz: bir önceki ziyarete döner; yeniden açılıp kapanan satış ziyaret kalır', async () => {
    const m = await join();
    const visit = async () => (await k.db.query('SELECT last_visit_at, visit_count FROM loyalty_members WHERE code = $1', [m.code])).rows[0];
    const buy = async () => pay((await k.kit.cmd(k.M(), await open(), { type: 'SET_CUSTOMER', customer: m.code })).ticket);
    await buy();
    const first = await visit();
    expect(first).toEqual({ last_visit_at: expect.any(Date), visit_count: 1 });
    const second = await buy();
    expect((await visit()).last_visit_at.getTime()).toBeGreaterThan(first.last_visit_at.getTime());
    const opened = (await k.kit.cmd(k.M(), second, { type: 'REOPEN', reason: 'Yanlış kapatıldı' })).ticket;
    expect(await visit()).toEqual(first);
    const again = (await k.kit.cmd(k.M(), opened, { type: 'PAYMENT_VOID', paymentId: opened.payments[0].id, reason: 'Yanlış yöntem' })).ticket;
    await pay(again);
    const back = await visit();
    expect(back.visit_count).toBe(2);
    expect(back.last_visit_at.getTime()).toBeGreaterThan(first.last_visit_at.getTime());
  });

  it('kartı dondurulan üye, puan kazandırmayan fiş, bozuk kod ve oturumsuz istek puan almaz', async () => {
    const m = await join();
    const t = await paid();
    await k.db.query(`UPDATE loyalty_members SET frozen_at = now() WHERE code = $1`, [m.code]);
    await claim(m.session, link(t.id)).expect(409);
    await k.db.query(`UPDATE loyalty_members SET frozen_at = NULL WHERE code = $1`, [m.code]);
    await claim(m.session, 'x'.repeat(112)).expect(404);
    await claim('yok', link(t.id)).expect(401);
    await k.db.query(`UPDATE loyalty_programs SET min_spend = 999999`);
    await claim(m.session, link(t.id)).expect(409);
    expect((await k.db.query('SELECT customer_ref FROM pos_tickets WHERE id = $1', [t.id])).rows[0].customer_ref).toBeNull();
    await k.db.query(`UPDATE loyalty_programs SET min_spend = 0`);
    await claim(m.session, link(t.id)).expect(200);
  });

  it('kademeye özel en az harcama programınkinden düşükse o fiş de puan verir', async () => {
    const tiers = (enabled: boolean) => k.kit.api(k.A).put('/loyalty/tiers').send({ businessId: k.A.businessId, enabled, items: [{ name: 'Üye', threshold: 0, rateBp: 500, minSpend: 0 }] }).expect(200);
    await k.db.query(`UPDATE loyalty_programs SET min_spend = 999999`);
    // Kazanımda satış anının kademesi geçerlidir: sonradan açılan kademe eski fişi açmaz.
    const early = await paid();
    await tiers(true);
    expect((await receipt(early.id)).claim).toBeNull();
    const t = await paid();
    expect((await receipt(t.id)).claim).toEqual({ appToken });
    const m = await join();
    expect((await claim(m.session, link(t.id)).expect(200)).body.points).toBe(1_500);
    await tiers(false);
    await k.db.query(`UPDATE loyalty_programs SET min_spend = 0`);
  });

  it('dünkü fişin puanı bugünkü ziyareti geriye almaz', async () => {
    const [old, today] = [await paid(), await open()];
    await k.db.query(`UPDATE pos_tickets SET closed_at = now() - interval '20 hours', opened_at = now() - interval '21 hours' WHERE id = $1`, [old.id]);
    const m = await join();
    await pay((await k.kit.cmd(k.M(), today, { type: 'SET_CUSTOMER', customer: m.code })).ticket);
    const last = async () => (await k.db.query('SELECT last_visit_at, visit_count FROM loyalty_members WHERE code = $1', [m.code])).rows[0];
    const before = await last();
    expect(before.visit_count).toBe(1);
    await claim(m.session, link(old.id)).expect(200);
    expect(await last()).toEqual({ last_visit_at: before.last_visit_at, visit_count: 2 });
  });

  it('ortak program kapalıyken müşteri uygulaması açılmaz: fişte düğme çıkmaz', async () => {
    const t = await paid();
    await k.kit.api(k.A).post('/branches').send({ businessId: k.A.businessId, name: 'Kadıköy' }).expect(201);
    const confirm = (await k.kit.api(k.A).get(`/loyalty/branch-programs/${k.A.branchId}/preview`).expect(200)).body.moving;
    await k.kit.api(k.A).post(`/loyalty/branch-programs/${k.A.branchId}/split`).send({ confirm }).expect(200);
    expect((await receipt(t.id)).claim).toEqual({ appToken });
    await k.db.query('UPDATE loyalty_programs SET active = false');
    expect((await receipt(t.id)).claim).toBeNull();
  });
});

describe('gün sonu alınmış günün fişi', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Kapalı Gün Kafe'); });
  afterAll(async () => k?.close());

  it('puanı yazılır; tutar, vergi, ödeme ve gün değişmez', async () => {
    const { kit, A, db, app, items } = k;
    const http = () => request(app.getHttpServer());
    await kit.api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await kit.api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    await kit.api(A).put('/pos-admin/loyalty/control/receipt-claim').send({ businessId: A.businessId, receiptClaim: true }).expect(200);
    const appToken = (await kit.api(A).get('/mobile-admin').query({ businessId: A.businessId }).expect(200)).body.appToken;
    const till = await k.open(0);
    const sold = await k.sell(items.kebap);
    await k.count(till.id, { cash: 30_000, endDay: false });
    await k.finish();
    expect((await k.rows('SELECT count(*)::int AS n FROM pos_drawer_days WHERE branch_id = $1'))[0].n).toBe(1);
    const money = async () => ({
      ticket: (await db.query('SELECT total, tax_total, subtotal, discount_total, treat_total, service_charge_total, business_date, closed_at, status FROM pos_tickets WHERE id = $1', [sold.id])).rows[0],
      payments: (await db.query('SELECT kind, status, amount, drawer_session_id, settled_at FROM pos_ticket_payments WHERE ticket_id = $1', [sold.id])).rows,
      sale: (await db.query('SELECT s.total, s.tax_total, s.business_date, s.sold_at FROM sales s JOIN pos_tickets t ON t.sale_id = s.id WHERE t.id = $1', [sold.id])).rows[0],
      saleItems: (await db.query('SELECT i.name, i.quantity, i.total FROM sale_items i JOIN pos_tickets t ON t.sale_id = i.sale_id WHERE t.id = $1', [sold.id])).rows,
      salePayments: (await db.query('SELECT p.method, p.amount FROM sale_payments p JOIN pos_tickets t ON t.sale_id = p.sale_id WHERE t.id = $1', [sold.id])).rows,
    });
    const before = await money();
    const token = receiptTrackingUrl({ accountId: A.accountId, branchId: A.branchId, ticketId: sold.id }, Date.now(), 'receipt').split('#')[1];
    const m = (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: 'Üye', consent: true }).expect(201)).body;
    const res = await http().post('/mobile-app/receipt-claim').set('x-member-session', m.session).send({ token });
    expect([res.status, res.body]).toEqual([200, { points: 1_500, balance: 1_500 }]);
    expect(await money()).toEqual(before);
    expect((await db.query('SELECT customer_ref FROM pos_tickets WHERE id = $1', [sold.id])).rows[0].customer_ref).toBe(`c:${m.code}`);
  });
});
