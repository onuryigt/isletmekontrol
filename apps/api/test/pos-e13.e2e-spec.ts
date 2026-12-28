import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import * as dates from '../src/workforce/dates';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('Kasada sadakat, cari ve personel alımı', () => {
  let app: INestApplication;
  let db: Client;
  let a: SignedUp;
  let b: SignedUp;
  let manager: Person;
  let device: string;
  let session: string;
  let foreign: ReturnType<typeof terminal>;
  let item: string;
  let gift: string;
  let other: string;
  let cash: string;
  let points: string;
  let staff: string;
  const { api, invite, pairedTerminal, terminal, login, cmd } = posKit(() => app, () => a);
  const pos = () => terminal(device, session);
  const root = '/pos-admin/loyalty';
  const setup = (extra = {}) => ({
    businessId: a.businessId, name: 'Deneme kartı', active: true, type: 'POINTS', productMode: true, earnRateBp: 500,
    earn: [{ itemId: item, points: 501 }], rewards: [{ itemId: gift, points: 1002 }], excluded: [],
    theme: 'Kahve', icon: 'Kahve', location: 'Kat 1', appleLogo: '', samsungLogo: '', samsungColor: '#abcdef', verifyEmail: true, qrTopUp: true, ...extra,
  });
  async function customer(name: string, balance = 0) {
    const m = (await api(a).post('/loyalty/members').send({ businessId: a.businessId, name, consent: true }).expect(201)).body;
    if (balance) await api(a).post('/loyalty/members/' + m.id + '/adjust').send({ points: balance, note: 'Başlangıç' }).expect(201);
    return m as { id: string; code: string };
  }
  const balance = async (id: string) => (await db.query('SELECT balance FROM loyalty_members WHERE id=$1', [id])).rows[0].balance;
  async function ticket(id: string, quantity: number, code?: string) {
    let t = (await pos().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(pos(), t, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    if (code) t = (await cmd(pos(), t, { type: 'SET_CUSTOMER', customer: code })).ticket;
    return (await pos().post('/pos/tickets/' + t.id + '/unlock').expect(200)).body.ticket;
  }
  const method = (kind: string) => api(a).post('/pos/payment-methods').send({ businessId: a.businessId, kind, name: 'Deneme ' + kind }).expect(201);
  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    a = await signup(app, 'Deneme bir');
    b = await signup(app, 'Deneme iki');
    for (const account of [a, b]) {
      const panel = api(account, account);
      for (const key of ['POS', 'FINANCE', 'LOYALTY']) await panel.put('/modules/' + key).send({ enabled: true }).expect(200);
      const businessId = account.businessId;
      await panel.put('/pos/ops/policy').send({ businessId, accountsEnabled: true, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
      const actor = await invite('Şube Müdürü', [{ branchId: account.branchId }], 'Deneme yetkilisi', account);
      await panel.put('/pos/staff/' + actor.membershipId + '/pin').send({ pin: '8642' }).expect(200);
      const pair = await pairedTerminal(account, account.branchId);
      const token = await login(pair.deviceToken, actor.membershipId, '8642');
      const create = async (name: string) => (await panel.post('/pos/menu/items').send({ businessId, name, price: 2000, taxRateBp: 1000 }).expect(201)).body.id;
      if (account === b) {
        foreign = terminal(pair.deviceToken, token);
        other = await create('Başka ürün');
      } else {
        manager = actor;
        device = pair.deviceToken;
        session = token;
        item = await create('Çay');
        gift = await create('Ödül');
      }
    }
    staff = (await method('STAFF_POINTS')).body.id;
    await api(a).put(root).send(setup()).expect(200);
    const methods = (await api(a).get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods;
    cash = methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    points = methods.find((m: { kind: string }) => m.kind === 'LOYALTY').id;
  });
  afterEach(() => { jest.restoreAllMocks(); });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('X-L01–04 kazanım ve ödül listeleri ayrı, iade satış anındaki puanı ters çevirir', async () => {
    const m = await customer('Üye bir');
    const t = await ticket(item, 2, m.code);
    const paid = (await cmd(pos(), t, { type: 'PAY', paymentMethodId: cash })).ticket;
    expect(await balance(m.id)).toBe(1002);
    await api(a).put(root).send(setup({ productMode: false })).expect(409);
    const g = await ticket(gift, 1, m.code);
    const quote = (await pos().get('/pos/tickets/' + g.id + '/loyalty').expect(200)).body;
    expect(quote).toMatchObject({ tier: { name: 'Gümüş', left: 1498 }, rewards: [{ cost: 1002, amount: 2000 }] });
    const reward = { type: 'PAY', paymentMethodId: points, mode: 'ITEMS', lines: [{ lineId: g.lines[0].id, quantity: 1 }] };
    const used = (await cmd(pos(), g, reward)).ticket;
    expect(await balance(m.id)).toBe(0);
    await cmd(pos(), used, { type: 'REFUND', reason: 'Müşteri iade etti', reasonNote: 'Deneme iadesi' });
    expect(await balance(m.id)).toBe(1002);
    await api(a).put(root).send(setup({ earn: [{ itemId: item, points: 10 }] })).expect(200);
    const partial = (await cmd(pos(), paid, { type: 'REFUND', reason: 'Müşteri iade etti', reasonNote: 'Kısmi iade', lines: [{ lineId: paid.lines[0].id, quantity: 1 }] })).ticket;
    expect(await balance(m.id)).toBe(501);
    await cmd(pos(), partial, { type: 'REFUND', reason: 'Müşteri iade etti', reasonNote: 'Kalan iade' });
    expect(await balance(m.id)).toBe(0);
    const records = (await api(a).get(root + '/records').query({ businessId: a.businessId, view: 'tickets', q: '#' + paid.number }).expect(200)).body;
    expect(records.items).toEqual([expect.objectContaining({ number: paid.number, mode: 'PRODUCT', points: 1002, refundedTotal: 4000 })]);
    await api(a).put(root).send(setup()).expect(200);
  });

  it('X-04 ve X-L05 karma ödemede ödül iadesi nakit ödeme ve kazanımı korur', async () => {
    const m = await customer('Karma deneme', 1002);
    const g = await ticket(gift, 1, m.code);
    const order = (await cmd(pos(), g, { type: 'ADD_ITEM', menuItemId: item, quantity: 1 })).ticket;
    const lines = [{ lineId: g.lines[0].id, quantity: 1 }];
    const mixed = (await cmd(pos(), order, { type: 'PAY', paymentMethodId: points, mode: 'ITEMS', lines })).ticket;
    const pending = await api(a).get(root + '/records').query({ businessId: a.businessId, view: 'history', status: 'PENDING', q: 'Karma' }).expect(200);
    expect(pending.body.items).toEqual([expect.objectContaining({ points: -1002 })]);
    const paid = (await cmd(pos(), mixed, { type: 'PAY', paymentMethodId: cash })).ticket;
    expect(await balance(m.id)).toBe(501);
    const refunded = (await cmd(pos(), paid, { type: 'REFUND', reason: 'Müşteri iade etti', reasonNote: 'Ödül iadesi', lines })).ticket;
    expect(refunded.payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'LOYALTY', amount: 2000, refundedAmount: 2000 }),
      expect.objectContaining({ kind: 'CASH', amount: 2000, refundedAmount: 0 }),
    ]));
    expect(await balance(m.id)).toBe(1503);
    const after = await db.query('SELECT earned_total, redeemed_total FROM loyalty_members WHERE id=$1', [m.id]);
    expect(after.rows[0]).toEqual({ earned_total: 501, redeemed_total: 0 });
  });

  it('D·E8 ve X-L01 · kesintiden sonra aynı kapanış iki kez gelirse para üstü ve kazanım tekrarlanmaz', async () => {
    const member = await customer('Kuyruk denemesi');
    const order = await ticket(item, 2, member.code);
    const partial = (await cmd(pos(), order, {
      type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount: 1000, tendered: 1500,
    })).ticket;
    const body = {
      clientOpId: randomUUID(), version: partial.version, type: 'PAY', paymentMethodId: cash,
      mode: 'AMOUNT', amount: 3000, expectedRemaining: 3000, tendered: 5000,
      offline: true, clientAt: partial.payments[0].createdAt,
    };
    const replay = async () => (await pos().post('/pos/replay').send({
      ops: [{ kind: 'COMMAND', ticketId: order.id, body }],
    }).expect(200)).body.results[0];
    for (const status of ['ok', 'duplicate']) {
      expect(await replay()).toMatchObject({
        status, ticket: { status: 'PAID', paidTotal: 4000, changeGiven: 2500,
          payments: [{ change: 500 }, { change: 2000, offline: true }] },
      });
      expect(await balance(member.id)).toBe(1002);
    }
    expect((await foreign.get('/pos/ops/' + body.clientOpId).expect(200)).body.applied).toBe(false);
  });

  it('X-04 iki adisyonda aynı ödül bir kez harcanır, ret bakiyeyi değiştirmez', async () => {
    const m = await customer('Üye iki', 1002);
    const orders = [await ticket(gift, 1, m.code), await ticket(gift, 1, m.code)];
    const results = await Promise.all(orders.map((t) => pos().post('/pos/tickets/' + t.id + '/commands').send({
      clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: points, mode: 'ITEMS', lines: [{ lineId: t.lines[0].id, quantity: 1 }],
    })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
    const denied = await api(a).get(root + '/records').query({ businessId: a.businessId, view: 'history', q: 'Üye iki', status: 'REJECTED' }).expect(200);
    expect(denied.body.items).toEqual([expect.objectContaining({ status: 'REJECTED', points: 0 })]);
    expect(results.find((r) => r.status === 422)?.body.code).toBe('LOYALTY_NOT_ENOUGH');
    expect(await balance(m.id)).toBe(0);
    expect((await db.query("SELECT count(*)::int AS n FROM loyalty_transactions WHERE member_id=$1 AND kind='REDEEM'", [m.id])).rows[0].n).toBe(1);
  });

  it('X-L05–06 kampanya iznini geri alınca e-posta aramadan çıkar, hesap sınırı korunur', async () => {
    const m = await customer('Üye üç');
    const card = { businessId: a.businessId, memberId: m.id, email: 'kart@deneme.invalid', consent: true };
    // Kurulumda e-posta doğrulaması zorunlu (verifyEmail): e-postayla arama yalnız doğrulanmış adreste bulur (u-sadakat-qr).
    const cards = (consent: string) => api(a).get(root + '/records').query({ businessId: a.businessId, view: 'cards', q: card.email, verified: 'yes', consent }).expect(200);
    await api(a).put(root + '/wallet').send(card).expect(200);
    await db.query('UPDATE pos_member_wallets SET verified_at=now() WHERE member_id=$1', [m.id]);
    expect((await cards('yes')).body.items).toHaveLength(1);
    await api(a).put(root + '/wallet').send({ ...card, consent: false }).expect(200);
    expect((await cards('no')).body.items).toHaveLength(0);
    await api(b, b).put(root + '/wallet').send({ ...card, businessId: b.businessId }).expect(404);
    await api(a).put(root).send(setup({ earn: [{ itemId: other, points: 10 }] })).expect(404);
    await api(a).get(root).query({ businessId: b.businessId }).expect([403, 404]);
    for (const view of ['history', 'tickets', 'cards']) {
      await api(b, b).get(root + '/records').query({ businessId: a.businessId, view }).expect([403, 404]);
    }
    await api(manager).put(root).send(setup()).expect(403);
  });

  it('X-M02 QR ret ve kabul aynı anda gerçekleşemez, günlük hak iki alımdan yalnız birini karşılar', async () => {
    jest.spyOn(dates, 'dayIn').mockReturnValue('2026-03-14');
    const id = manager.membershipId;
    await api(a).put('/pos-admin/staff-points/items/' + item).send({ staffAllowed: true, staffPoints: 50 }).expect(200);
    const wallet = '/pos-admin/staff-points/wallets/' + id;
    await api(a).put(wallet).send({ businessId: a.businessId, dailyPoints: 0, drinkItemId: other }).expect(404);
    await api(a).put(wallet).send({ businessId: a.businessId, dailyPoints: 0, drinkItemId: item }).expect(200);
    // Çalışanın Puanım ekranı kalan ücretsiz hakkı bu yanıttan yazar.
    const right = async () => (await api(manager).get('/me/staff-points').query({ businessId: a.businessId }).expect(200)).body;
    expect(await right()).toMatchObject({ drinkItemId: item, freeItemLeft: 1, drinkUsed: false });
    async function request() {
      const t = await ticket(item, 1);
      const r = (await pos().post('/pos/tickets/' + t.id + '/staff-purchase').send({ lines: [{ lineId: t.lines[0].id }] }).expect(200)).body;
      return { path: '/me/staff-points/purchases/' + r.token, complete: '/pos/staff-purchases/' + r.id + '/complete' };
    }
    const trial = await ticket(item, 2);
    const pinned = (await cmd(pos(), trial, { type: 'PAY', mode: 'ITEMS', paymentMethodId: staff, lines: [{ lineId: trial.lines[0].id, quantity: 1 }], staffMembershipId: id, staffPin: '8642' })).ticket;
    await cmd(pos(), pinned, { type: 'PAYMENT_VOID', paymentId: pinned.payments[0].id, reason: 'Diğer', reasonNote: 'Deneme iptali' });
    const denied = await request();
    await api(b, b).post(denied.path + '/reject').expect(404);
    expect((await api(manager).post(denied.path + '/reject').expect(200)).body.status).toBe('REJECTED');
    await api(manager).post(denied.path + '/confirm').expect(409);
    const asks = [await request(), await request()];
    for (const ask of asks) {
      expect((await api(manager).get(ask.path).expect(200)).body).toMatchObject({ required: 0, drinkSaving: 50, short: 0 });
      await api(manager).post(ask.path + '/confirm').expect(200);
    }
    await api(manager).post(asks[0].path + '/reject').expect(409);
    const done = await Promise.all(asks.map((ask) => pos().post(ask.complete)));
    expect(done.map((r) => r.status).sort()).toEqual([200, 422]);
    const ok = done.findIndex((r) => r.status === 200);
    expect((await api(manager).get(asks[ok].path).expect(200)).body.status).toBe('COMPLETED');
    const spend = await db.query("SELECT points, daily_points, drink_item_id FROM pos_staff_point_txs WHERE membership_id=$1 AND kind='SPEND' AND reversed_at IS NULL", [id]);
    expect(spend.rows).toEqual([{ points: 0, daily_points: 0, drink_item_id: item }]);
    expect(await right()).toMatchObject({ drinkItemId: item, freeItemLeft: 0, drinkUsed: true });
    const retry = asks[ok];
    await pos().post(retry.complete).expect(200);
    expect((await db.query("SELECT count(*)::int AS n FROM pos_staff_point_txs WHERE membership_id=$1 AND kind='SPEND' AND reversed_at IS NULL", [id])).rows[0].n).toBe(1);
  });

  it('D·P8, X-03, X-08/11 tahsilat net yazılır, indirim ayrı düşer, QR talebi para yaratmaz', async () => {
    const fields = { name: 'Örnek', surname: 'Cari' };
    await pos().post('/pos/accounts').send(fields).expect(400);
    const party = (await pos().post('/pos/accounts').send({ ...fields, phone: '0000000000' }).expect(200)).body;
    const path = '/pos/accounts/' + party.id;
    expect((await pos().get('/pos/accounts').query({ initial: 'Ö' }).expect(200)).body.items[0].name).toBe('Örnek Cari');
    await db.query("INSERT INTO pos_account_entries(id,account_id,business_id,party_id,kind,amount,by_name) VALUES($1,$2,$3,$4,'CHARGE',-1000,'Deneme')", [randomUUID(), a.accountId, a.businessId, party.id]);
    const qr = (await pos().post(path + '/top-up').send({ amount: 25000 }).expect(200)).body;
    expect(qr.qr).toMatch(/^data:image\/png/);
    await foreign.post(path + '/top-up').send({ amount: 100 }).expect(404);
    await foreign.get('/pos/balance-requests/' + qr.id).expect(404);
    expect((await pos().get('/pos/balance-requests/' + qr.id).expect(200)).body.status).toBe('PENDING');
    const collect = { amount: 1000, method: 'CASH', discount: 100 };
    await foreign.post(path + '/collect').send(collect).expect(404);
    const result = (await pos().post(path + '/collect').send(collect).expect(200)).body;
    expect(result).toMatchObject({ net: 900, discount: 100, account: { balance: 0 } });
    await pos().post(path + '/collect').send(collect).expect(400);
    expect((await pos().get(path).expect(200)).body.entries).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'COLLECTION', amount: 900 }), expect.objectContaining({ kind: 'ADJUST', amount: 100 })]));
  });

  it('hazır yükleme tutarları ve varsayılanı cari kartında döner; bilmeyen ekran silmez', async () => {
    const put = async (settings: object, status = 200) => (await api(a).put('/pos/settings').send({ businessId: a.businessId, settings }).expect(status)).body;
    const party = (await pos().post('/pos/accounts').send({ name: 'Hazır', surname: 'Tutar', phone: '0000000001' }).expect(200)).body;
    const options = async () => (await pos().get('/pos/accounts/' + party.id).expect(200)).body.account.topUpOptions;
    // Ayar yapılmamışken kasadaki bugünkü kısayollar.
    expect(await options()).toEqual({ amounts: [10000, 25000, 50000], default: null });
    await put({ topUpDefault: 25000 });
    expect(await options()).toEqual({ amounts: [10000, 25000, 50000], default: 25000 });
    expect((await put({ topUpAmounts: [50000, 10000, 10000], topUpDefault: 50000 })).keys).toContain('topUpAmounts');
    expect(await options()).toEqual({ amounts: [10000, 50000], default: 50000 });
    // Tam listeyi bu alanlar olmadan yollayan ekran kayıtlı tutarları bozmaz.
    await put({});
    expect(await options()).toEqual({ amounts: [10000, 50000], default: 50000 });
    // Listeden çıkan varsayılan kendiliğinden düşer.
    await put({ topUpAmounts: [10000, 20000] });
    expect(await options()).toEqual({ amounts: [10000, 20000], default: null });
    for (const bad of [{ topUpAmounts: [0] }, { topUpAmounts: [1.5] }, { topUpAmounts: [1, 2, 3, 4, 5, 6, 7] }, { topUpAmounts: [100], topUpDefault: 200 }, { topUpDefault: 'x' }]) await put(bad, 400);
    await api(a).post('/pos/terminal-profiles').send({ businessId: a.businessId, name: 'Dar', role: 'CASHIER', settings: { topUpAmounts: [100] } }).expect(400);
    // Hazır tutar kolaylıktır; başka tutar yine istenebilir.
    expect((await pos().post('/pos/accounts/' + party.id + '/top-up').send({ amount: 12345 }).expect(200)).body.amount).toBe(12345);
    await put({ topUpAmounts: [] });
    expect(await options()).toEqual({ amounts: [], default: null });
    await put({ topUpAmounts: null, topUpDefault: null });
    expect(await options()).toEqual({ amounts: [10000, 25000, 50000], default: null });
  });
});
