import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { defaults } from '../src/pos/delivery/settings';
import { TillCashService } from '../src/pos/drawer/till-cash.service';
import { createTestApp, signup } from './helpers';
import { deliveryKit } from './pos-delivery-kit';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240000);
const LIMITS = '/pos-admin/cash-limits';

/** Nakit sınırı: tek işlem sınırı adisyonun bütün nakdine, kasa sınırı çekmecede olması gereken paraya bakar. */
describe('Nakit sınırı', () => {
  let k: Till, second: INestApplication, session: string;
  const admin = () => k.kit.api(k.A);
  const put = (body: object, who = admin()) => who.put(LIMITS).send({ businessId: k.A.businessId, ...body });
  const single = (mode: string, limit?: number) => put({ single: { mode, ...(limit ? { limit } : {}) } }).expect(200);
  const off = async () => { await k.db.query('DELETE FROM pos_cash_limits WHERE account_id=$1', [k.A.accountId]); };
  const breaches = async () => (await k.db.query('SELECT * FROM pos_cash_limit_breaches WHERE account_id=$1 ORDER BY created_at', [k.A.accountId])).rows;
  const cash = (t: any, amount: number, status = 200, terminal = k.M()) => k.kit.cmd(terminal, t, { type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount }, status);
  const ticket = () => k.ticketWith(k.M(), [[k.items.buyuk, 1]]);
  const notices = async () => (await k.db.query("SELECT * FROM notifications WHERE account_id=$1 AND kind='POS_TILL_CASH' ORDER BY created_at", [k.A.accountId])).rows;

  beforeAll(async () => {
    k = await tillKit('Nakit kafe', ['FINANCE']);
    second = await createTestApp();
    session = (await k.open(0)).id;
  });
  afterAll(async () => { await second?.close(); await k?.close(); });

  it('sınır belirlenmemişken yanıtlar ve ödeme bugünkü gibidir', async () => {
    const t = await ticket();
    const paid = await cash(t, 100000);
    expect(paid.ticket.status).toBe('PAID');
    expect(JSON.stringify(paid)).not.toContain('cashLimit');
    expect(JSON.stringify((await k.W().get('/pos/drawers/status').expect(200)).body)).not.toContain('cashLimit');
    expect(await k.state()).not.toHaveProperty('cashLimit');
    expect((await k.W().get('/pos/terminal/ops').expect(200)).body).not.toHaveProperty('cashLimit');
    expect(await breaches()).toEqual([]);
  });

  it('engelle: üçe bölünen nakit sınırdan kaçamaz; tam eşit geçer, bir kuruş fazlası geçmez', async () => {
    await single('BLOCK', 70000);
    expect((await k.W().get('/pos/terminal/ops').expect(200)).body.cashLimit).toEqual({ mode: 'BLOCK', limit: 70000 });
    let t = await ticket();
    t = (await cash(t, 30000)).ticket;
    t = (await cash(t, 30000)).ticket;
    const refused = await cash(t, 10001, 422);
    expect(refused).toMatchObject({ code: 'CASH_LIMIT_EXCEEDED', limit: 70000, cashTaken: 60000, cashTotal: 70001, cashRemaining: 10000 });
    expect(refused.message).toContain('en çok 700');
    t = (await cash(t, 10000)).ticket;
    await cash(t, 1, 422);
    expect(await breaches()).toEqual([]);
    // Kalan başka yöntemle alınır; ödemenin nakde çevrilmesi de aynı sınırdan geçer.
    t = await k.pay(t, k.methods.meal, { mode: 'FULL', amount: 30000, externalCardConfirmed: true });
    expect(t.status).toBe('PAID');
    const card = t.payments.find((p: any) => p.kind === 'MEAL_CARD');
    expect(await k.kit.cmd(k.M(), t, { type: 'PAYMENT_EDIT', paymentId: card.id, paymentMethodId: k.methods.cash.id }, 422)).toMatchObject({ code: 'CASH_LIMIT_EXCEEDED' });
    // Silinen nakit sayılmaz.
    let other = await ticket();
    other = (await cash(other, 70000)).ticket;
    other = (await k.kit.cmd(k.M(), other, { type: 'PAYMENT_VOID', paymentId: other.payments[0].id, reason: 'Yanlış tutar' })).ticket;
    other = (await cash(other, 70000)).ticket;
    // Panelden alınan nakit de aynı kapıdan geçer.
    const panel = await admin().post(`/pos-admin/tickets/${other.id}/payments`).send({ paymentMethodId: k.methods.cash.id });
    expect([panel.status, panel.body.code]).toEqual([422, 'CASH_LIMIT_EXCEEDED']);
  });

  it('aynı adisyona iki kasadan aynı anda gelen nakitlerden yalnız biri sınıra sığar', async () => {
    const t = await ticket();
    const send = () => k.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 50000 });
    const all = await Promise.all([send(), send(), send()]);
    expect(all.filter(r => r.status === 200)).toHaveLength(1);
    const { rows: [sum] } = await k.db.query("SELECT sum(amount)::int AS n FROM pos_ticket_payments WHERE ticket_id=$1 AND status='SUCCESS'", [t.id]);
    expect(sum.n).toBe(50000);
  });

  it('uyar: ödeme alınır, yanıt aşımı söyler ve kayıt işaretlenir', async () => {
    await single('WARN', 70000);
    let t = await ticket();
    t = (await cash(t, 70000)).ticket;
    const clientOpId = randomUUID();
    const body = { clientOpId, version: t.version, type: 'PAY', paymentMethodId: k.methods.cash.id, mode: 'AMOUNT', amount: 1 };
    const over = (await k.M().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200)).body;
    expect(over.result.cashLimit).toEqual({ mode: 'WARN', limit: 70000, cashTotal: 70001, over: 1 });
    await k.M().post(`/pos/tickets/${t.id}/commands`).send(body).expect(200);
    expect(await breaches()).toEqual([expect.objectContaining({ source: 'TICKET', owner_id: t.id, mode: 'WARN', limit_amount: 70000, cash_total: 70001, amount: 1, offline: false, by_name: 'Mine Müdür' })]);
  });

  it('kesinti sırasında alınan para engelle seçiliyken de reddedilmez, işaretlenir', async () => {
    await single('BLOCK', 70000);
    const before = (await breaches()).length;
    const { id, results } = await k.offlineSale(k.items.buyuk, 100000, new Date());
    expect(results.map(r => r.status)).toEqual(results.map(() => 'ok'));
    const rows = await breaches();
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)).toMatchObject({ owner_id: id, mode: 'BLOCK', cash_total: 100000, offline: true });
    const day = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
    const list = (await admin().get(LIMITS + '/breaches').query({ branchId: k.A.branchId, from: day, to: day }).expect(200)).body;
    expect(list.items[0]).toMatchObject({ source: 'TICKET', ownerId: id, ticketNumber: expect.any(Number), over: 30000, offline: true, active: true });
  });

  it('cariden aynı gün parça parça alınan nakit birlikte sayılır; kart sınıra girmez', async () => {
    await admin().put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    const { id } = (await k.M().post('/pos/accounts').send({ name: 'Nakit cari' }).expect(200)).body;
    const collect = (body: object) => k.M().post(`/pos/accounts/${id}/collect`).send({ method: 'CASH', ...body });
    await collect({ amount: 40000 }).expect(200);
    await collect({ amount: 90000, method: 'EFT' }).expect(200);
    expect((await collect({ amount: 30001 }).expect(422)).body).toMatchObject({ code: 'CASH_LIMIT_EXCEEDED', cashTaken: 40000, cashRemaining: 30000 });
    const exact = (await collect({ amount: 30000 }).expect(200)).body;
    expect(Object.keys(exact).sort()).toEqual(['account', 'discount', 'entry', 'net']);
    await single('WARN', 70000);
    expect((await collect({ amount: 500 }).expect(200)).body.cashLimit).toEqual({ mode: 'WARN', limit: 70000, cashTotal: 70500, over: 500 });
    // İki kasadan aynı anda gelen iki tahsilat sınırı birlikte aşamaz.
    await single('BLOCK', 100000);
    const race = await Promise.all([collect({ amount: 29500 }), collect({ amount: 29500 })]);
    expect(race.map(r => r.status).sort()).toEqual([200, 422]);
  });

  it('şubenin sınırı işletmeninkini ezer; boş bırakılan alan işletmeden gelir', async () => {
    await off();
    await put({ single: { mode: 'BLOCK', limit: 50000 }, tillLimit: 900000 }).expect(200);
    const site = (body: { branches: any[] }) => body.branches.find(b => b.id === k.A.branchId);
    let view = (await put({ branchId: k.A.branchId, single: { mode: 'OFF' } }).expect(200)).body;
    expect(site(view)).toMatchObject({ own: { single: { mode: 'OFF', limit: null }, tillLimit: null }, effective: { single: null, till: 900000 } });
    await cash(await ticket(), 100000);
    view = (await put({ branchId: k.A.branchId, single: null, tillLimit: 0 }).expect(200)).body;
    expect(site(view)).toMatchObject({ own: { single: null, tillLimit: 0 }, effective: { single: { mode: 'BLOCK', limit: 50000 }, till: null } });
    view = (await put({ branchId: k.A.branchId, tillLimit: null }).expect(200)).body;
    expect(site(view)).toMatchObject({ own: null, effective: { till: 900000 } });
    for (const bad of [{ single: { mode: 'WARN' } }, { single: { mode: 'WARN', limit: 0 } }, { single: { mode: 'X', limit: 5 } }, { tillLimit: -1 }]) await put(bad).expect(400);
    await Promise.all([put({ tillLimit: 100 }).expect(200), put({ tillLimit: 100 }).expect(200)]);
    expect((await k.db.query('SELECT id FROM pos_cash_limits WHERE account_id=$1', [k.A.accountId])).rows).toHaveLength(1);
    await off();
  });

  it('kasa sınırı aşılınca kasada uyarı çıkar, tutarı yalnız rapor yetkisi olan görür; yöneticiye tek bildirim gider', async () => {
    const status = async (t = k.W()) => (await t.get('/pos/drawers/status').expect(200)).body.cashLimit;
    const run = (app = k.app) => app.get(TillCashService).run();
    // Çekmecede olması gereken para, ara sayımın gösterdiği tutardır.
    const { expected } = (await k.M().post(`/pos/drawers/${k.drawerId}/spot-counts`).send({ clientRequestId: randomUUID(), sessionId: session, cash: 0 }).expect(200)).body;
    await put({ tillLimit: expected }).expect(200);
    expect(await status()).toEqual({ over: false });
    expect(await run()).toBe(0);
    await k.sell(k.items.cay);
    expect(await status()).toEqual({ over: true });
    expect(await status(k.M())).toEqual({ over: true, limit: expected, cash: expected + 2000, excess: 2000 });
    expect((await k.W().get('/pos/day-end').expect(200)).body.cashLimit).toEqual({ over: true });
    expect((await k.state()).cashLimit).toMatchObject({ over: true, excess: 2000 });
    const card = async () => (await admin().get('/pos-admin/drawers').expect(200)).body[0];
    expect(await card()).toMatchObject({ alerts: expect.arrayContaining(['POS_TILL_CASH']), tillCash: { over: true, excess: 2000 } });
    const attention = (await admin().get('/overview/today').expect(200)).body.attention.items.find((i: { kind: string }) => i.kind === 'POS_TILL_CASH');
    expect(attention).toMatchObject({ branchId: k.A.branchId, data: { amount: expected + 2000, limit: expected } });

    expect((await Promise.all([run(), run(second)])).sort()).toEqual([0, 1]);
    const rows = await notices();
    const managers = (await k.db.query("SELECT m.id FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.account_id=$1 AND (r.is_owner OR r.name='Şube Müdürü')", [k.A.accountId])).rows;
    expect(rows.map(r => r.membership_id).sort()).toEqual(managers.map(m => m.id).sort());
    expect(rows[0].title).toMatch(/^Kasada nakit birikti: /);
    expect(rows[0].title + rows[0].body).not.toMatch(/\d{2,}/);
    await k.sell(k.items.cay);
    expect(await run()).toBe(0);

    // Para çıkınca uyarı hemen kapanır; sınır yeniden aşılınca yeni bir bildirim gider.
    const move = (body: object) => k.M().post(`/pos/drawers/${k.drawerId}/movements`).send({ reason: 'Bankaya yatırıldı', ...body }).expect(200);
    await move({ kind: 'DROP', amount: 1000 });
    expect(await status()).toEqual({ over: true });
    expect(await run()).toBe(0);
    await move({ kind: 'DROP', amount: 3000 });
    expect(await status()).toEqual({ over: false });
    expect((await card()).alerts).not.toContain('POS_TILL_CASH');
    await k.sell(k.items.cay);
    expect(await run()).toBe(1);
    expect(await notices()).toHaveLength(rows.length * 2);
    // Sınır kapatılınca uyarı da kalkar.
    await put({ tillLimit: 0 }).expect(200);
    expect(await status()).toBeUndefined();
    expect(await run()).toBe(0);
    expect((await k.db.query('SELECT id FROM pos_till_cash_alerts WHERE account_id=$1 AND cleared_at IS NULL', [k.A.accountId])).rows).toEqual([]);
    await off();
  });

  it('yalnız yetkili kişi kendi şubesinin ve hesabının sınırını görür, değiştirir', async () => {
    const { kit, A, manager, cashier } = k;
    const branch = (await admin().post('/branches').send({ businessId: A.businessId, name: 'Uzak şube' }).expect(201)).body;
    const boss = kit.api(manager), clerk = kit.api(cashier);
    await clerk.get(LIMITS).query({ businessId: A.businessId }).expect(403);
    await put({ tillLimit: 5 }, clerk).expect(403);
    await put({ tillLimit: 5 }, boss).expect(403);
    await put({ tillLimit: 5, branchId: branch.id }, boss).expect(403);
    const seen = (await put({ tillLimit: 5, branchId: A.branchId }, boss).expect(200)).body;
    expect(seen).toMatchObject({ canEditBusiness: false, branches: [{ id: A.branchId }] });
    const range = { from: '2027-01-01', to: '2027-01-02' };
    await clerk.get(LIMITS + '/breaches').query({ branchId: A.branchId, ...range }).expect(403);
    await boss.get(LIMITS + '/breaches').query({ branchId: branch.id, ...range }).expect(403);
    await boss.get(LIMITS + '/breaches').query({ branchId: A.branchId, from: '2027-01-01', to: '2028-01-01' }).expect(400);
    const foreign = await signup(k.app, 'Yabancı hesap');
    const stranger = kit.api(foreign, foreign);
    await stranger.put('/modules/POS').send({ enabled: true }).expect(200);
    await stranger.get(LIMITS).query({ businessId: A.businessId }).expect(404);
    await stranger.put(LIMITS).send({ businessId: A.businessId, tillLimit: 5 }).expect(404);
    await stranger.put(LIMITS).send({ businessId: foreign.businessId, branchId: A.branchId, tillLimit: 5 }).expect(404);
    await stranger.get(LIMITS + '/breaches').query({ branchId: A.branchId, ...range }).expect(404);
    expect((await k.db.query('SELECT branch_id, till_limit FROM pos_cash_limits WHERE account_id=$1', [A.accountId])).rows).toEqual([{ branch_id: A.branchId, till_limit: 5 }]);
    await off();
  });

  it('kuryenin kapıda aldığı nakit teslimi durdurmaz, işaretlenir', async () => {
    const a = await deliveryKit(k.app, 'Kurye nakdi');
    await k.db.query("INSERT INTO pos_cash_limits(id,account_id,business_id,single_mode,single_limit,updated_by_name) SELECT $1,account_id,business_id,'BLOCK',100,'Deneme' FROM branches WHERE id=$2", [randomUUID(), a.branchId]);
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId] });
    const shift = (await a.post('/shift/open', { membershipId: a.membershipId })).body;
    const order = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY' }))).body;
    await a.act(order.id, 'approve', { minutes: 15 });
    await a.act(order.id, 'prepared');
    await a.act(order.id, 'call', { shiftId: shift.id });
    await a.act(order.id, 'handover');
    await a.act(order.id, 'deliver');
    const { rows } = await k.db.query('SELECT mode, offline, cash_total FROM pos_cash_limit_breaches WHERE branch_id=$1', [a.branchId]);
    expect(rows).toEqual([{ mode: 'BLOCK', offline: false, cash_total: 10000 }]);
  });
});
