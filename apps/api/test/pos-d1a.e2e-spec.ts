/**
 * D1a: satış ekranı geriye dönük düzeltmeleri uçtan uca — personel oturumunu
 * sunucuda bitirmek (D1-13), PIN'le doğrudan giriş (D1-11), önceki
 * adisyonlar (D1-2), ödeme yöntemi sırası / hızlı ödeme / kısayol (D1-4,
 * D1-10) ve yeni işletme ayarları. Gerçek PostgreSQL ve kısıtlı rolle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('D1a satış ekranı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let waiter: Person;
  let manager: Person;
  let deviceToken: string;
  let terminalId: string;
  let itemId: string;
  let cash: { id: string; name: string };
  let card: { id: string; name: string };
  let meal: { id: string; name: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const del = (session?: string) => {
    const r = request(app.getHttpServer()).delete('/pos/session').set('Authorization', `Bearer ${deviceToken}`);
    return session ? r.set('X-Pos-Session', session) : r;
  };

  async function sale(session: string, method: { id: string }, qty = 1) {
    const T = terminal(deviceToken, session);
    let t = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(T, t, { type: 'ADD_ITEM', menuItemId: itemId, ...(qty > 1 ? { quantity: qty } : {}) })).ticket;
    return (await cmd(T, t, { type: 'PAY', paymentMethodId: method.id, ...(method === cash ? { tendered: t.total } : method === meal ? { externalCardConfirmed: true, amount: t.total } : {}) })).ticket;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'D1a Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Kasa');
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Burak Garson');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mehmet Müdür');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    await api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin: '736912' }).expect(200);
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '4826' }).expect(200);
    const t = await pairedTerminal(A, A.branchId, 'Kasa 1');
    deviceToken = t.deviceToken;
    terminalId = t.id;
    itemId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 1_500, taxRateBp: 1000 }).expect(201)).body.id;
    const methods = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods;
    cash = methods.find((m: any) => m.kind === 'CASH');
    card = methods.find((m: any) => m.kind === 'CARD');
    meal = methods.find((m: any) => m.kind === 'MEAL_CARD');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('D1-13: kilitten sonra eski belirteçle komut 401 POS_SESSION_REQUIRED; sonraki giriş etkilenmez; tekrar çağrı sorunsuz', async () => {
    const old = await login(deviceToken, cashier.membershipId, '2580');
    const T = terminal(deviceToken, old);
    const t = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const res = await del(old).expect(200);
    expect(res.body).toEqual({ ok: true, ended: true });
    const after = await T.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: itemId }).expect(401);
    expect(after.body.code).toBe('POS_SESSION_REQUIRED');
    await T.get('/pos/session').expect(401);
    // Çevrimdışı kuyruktan ikinci kez gelirse yine 200.
    expect((await del(old).expect(200)).body).toEqual({ ok: true, ended: false });
    // Oturumsuz ya da uydurma jetonla: sessiz.
    await del().expect(200);
    await del('pss_uydurma').expect(200);
    // Yeni giriş geçerli; eski jetonun yeniden "bitirilmesi" yeni oturumu düşürmez.
    const fresh = await login(deviceToken, cashier.membershipId, '2580');
    await del(old).expect(200);
    await terminal(deviceToken, fresh).get('/pos/session').expect(200);
    // Başka terminalin jetonu bu terminalde bitirilemez.
    const other = await pairedTerminal(A, A.branchId, 'Kasa 2');
    const s2 = await login(other.deviceToken, cashier.membershipId, '2580');
    expect((await del(s2).expect(200)).body.ended).toBe(false);
    await terminal(other.deviceToken, s2).get('/pos/session').expect(200);
    // Cihaz anahtarı olmadan 401.
    await request(app.getHttpServer()).delete('/pos/session').set('X-Pos-Session', fresh).expect(401);
  });

  it('D1-11: PIN\'le doğrudan giriş: tek eşleşme oturum açar, hane sayısı listede, iki kişide aynı PIN 409, hatalar terminal sayacına', async () => {
    const home = await terminal(deviceToken).get('/pos/terminal').expect(200);
    const lens = Object.fromEntries(home.body.staff.map((s: any) => [s.name, s.pinLength]));
    expect(lens).toMatchObject({ 'Ayşe Kasa': 4, 'Burak Garson': 6, 'Mehmet Müdür': 4 });
    const ok = await terminal(deviceToken).post('/pos/session/pin').send({ pin: '736912' }).expect(200);
    expect(ok.body.staff).toMatchObject({ membershipId: waiter.membershipId, name: 'Burak Garson' });
    await terminal(deviceToken, ok.body.sessionToken).get('/pos/session').expect(200);
    // Biçim dışı PIN 400; hatalı PIN 401 ve kalan hak (kişinin sayacına yazılmaz).
    await terminal(deviceToken).post('/pos/session/pin').send({ pin: '12' }).expect(400);
    const bad = await terminal(deviceToken).post('/pos/session/pin').send({ pin: '9137' }).expect(401);
    expect(bad.body).toMatchObject({ code: 'POS_PIN_INVALID', attemptsLeft: 9 });
    const pins = await db.query(`SELECT failed_attempts FROM pos_staff_pins WHERE membership_id = $1`, [cashier.membershipId]);
    expect(pins.rows[0].failed_attempts).toBe(0);
    // Doğru giriş sayacı sıfırlar.
    await terminal(deviceToken).post('/pos/session/pin').send({ pin: '2580' }).expect(200);
    expect((await db.query(`SELECT direct_pin_fails FROM pos_terminals WHERE id = $1`, [terminalId])).rows[0].direct_pin_fails).toBe(0);
    // Aynı PIN iki kişide (yeni PIN verirken engellenir, eskiden kalmış olabilir): ad seçilmeli.
    expect((await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '2580' }).expect(409)).body.code).toBe('POS_PIN_TAKEN');
    await db.query('UPDATE pos_staff_pins SET pin_hash = (SELECT pin_hash FROM pos_staff_pins WHERE membership_id = $1) WHERE membership_id = $2', [cashier.membershipId, manager.membershipId]);
    const amb = await terminal(deviceToken).post('/pos/session/pin').send({ pin: '2580' }).expect(409);
    expect(amb.body.code).toBe('POS_PIN_AMBIGUOUS');
    await login(deviceToken, manager.membershipId, '2580');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '4826' }).expect(200);
    // 10 hatada doğrudan giriş kapanır; adla giriş sürer.
    for (let i = 0; i < 9; i++) await terminal(deviceToken).post('/pos/session/pin').send({ pin: '9137' }).expect(401);
    const locked = await terminal(deviceToken).post('/pos/session/pin').send({ pin: '9137' }).expect(423);
    expect(locked.body.code).toBe('POS_DIRECT_PIN_LOCKED');
    await terminal(deviceToken).post('/pos/session/pin').send({ pin: '2580' }).expect(423);
    await login(deviceToken, cashier.membershipId, '2580');
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.direct_pin_locked'`, [A.accountId]);
    expect(audit.rows[0].n).toBe(1);
    await db.query(`UPDATE pos_terminals SET direct_pin_locked_until = NULL WHERE id = $1`, [terminalId]);
  });

  it('D1-4, D1-10: sıra pakete iner; hızlı ödeme ve kısayol; aynı kısayol 409; F2 400; arşivde tuş serbest', async () => {
    const session = await login(deviceToken, cashier.membershipId, '2580');
    await api(A).put('/pos/payment-methods/order').send({ businessId: A.businessId, ids: [meal.id, card.id, cash.id] }).expect(200);
    let pkg = (await terminal(deviceToken, session).get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.paymentMethods.map((m: any) => m.id)).toEqual([meal.id, card.id, cash.id]);
    // Liste yalnız bu işletmenin yöntemleri; personel sıralayamaz.
    await api(A).put('/pos/payment-methods/order').send({ businessId: A.businessId, ids: [meal.id, randomUUID()] }).expect(400);
    await api(cashier).put('/pos/payment-methods/order').send({ businessId: A.businessId, ids: [cash.id] }).expect(403);
    await api(B, B).put('/pos/payment-methods/order').send({ businessId: A.businessId, ids: [cash.id] }).expect(404);
    await api(B, B).put('/pos/payment-methods/order').send({ businessId: B.businessId, ids: [cash.id] }).expect(400);

    await api(A).patch(`/pos/payment-methods/${card.id}`).send({ fastPayment: true, shortcut: 'F3' }).expect(200);
    // İki istemci aynı sütunu kullanır. Ayrılmış tuşlar iki adla da reddedilir.
    const same = await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcutKey: 'F3' }).expect(400);
    expect(same.body.code).toBe('POS_SHORTCUT_TAKEN');
    await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcutKey: 'F5', shortcut: 'F1' }).expect(400);
    for (const shortcutKey of ['F2', 'F4', 'F6', 'F7']) {
      await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcutKey }).expect(400);
    }
    await api(B, B).patch(`/pos/payment-methods/${card.id}`).send({ shortcutKey: 'F5' }).expect(404);
    const clash = await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcut: 'F3' }).expect(409);
    expect(clash.body).toMatchObject({ code: 'POS_SHORTCUT_TAKEN' });
    expect(clash.body.message).toContain('Kredi kartı');
    await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'OTHER', name: 'Havale', shortcut: 'F3' }).expect(409);
    await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcut: 'F2' }).expect(400);
    // POS-4: F4 kalem, F6 adisyon işlemleri.
    await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcut: 'F4' }).expect(400);
    await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcut: 'F6' }).expect(400);
    await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcut: 'F13' }).expect(400);
    pkg = (await terminal(deviceToken, session).get('/pos/menu/terminal').expect(200)).body;
    expect(pkg.paymentMethods.find((m: any) => m.id === card.id)).toMatchObject({ fastPayment: true, shortcut: 'F3', shortcutKey: 'F3' });
    expect(pkg.paymentMethods.find((m: any) => m.id === meal.id)).toMatchObject({ fastPayment: false, shortcut: null });
    // Arşivlenen yöntemin tuşu başkasına verilebilir; arşivden dönen çakışırsa 409.
    const havale = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'OTHER', name: 'Havale', shortcut: 'F5' }).expect(201)).body;
    await api(A).patch(`/pos/payment-methods/${havale.id}`).send({ archived: true }).expect(200);
    await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcut: 'F5' }).expect(200);
    await api(A).patch(`/pos/payment-methods/${havale.id}`).send({ archived: false }).expect(409);
    // Kısayol kaldırılır.
    await api(A).patch(`/pos/payment-methods/${meal.id}`).send({ shortcut: null }).expect(200);
    const list = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods;
    expect(list.find((m: any) => m.id === meal.id)).toMatchObject({ shortcut: null, shortcutKey: null });
  });

  it('D1-10, A·S-14: yeni ayarlar (ödeme onayı, ödeme sonrası, ekran klavyesi) kaydedilir ve terminale iner', async () => {
    await api(A).put('/pos/settings').send({ businessId: A.businessId, settings: { confirmPayment: false, afterPayment: 'PIN', onScreenKeyboard: true } }).expect(200);
    const session = await login(deviceToken, cashier.membershipId, '2580');
    const eff = (await terminal(deviceToken, session).get('/pos/terminal/settings').expect(200)).body;
    expect(eff.settings).toMatchObject({ confirmPayment: false, afterPayment: 'PIN', onScreenKeyboard: true });
    expect(eff.can).toMatchObject({ manage: false });
    await api(A).put('/pos/settings').send({ businessId: A.businessId, settings: { afterPayment: 'NOPE' } }).expect(400);
    const m = await login(deviceToken, manager.membershipId, '4826');
    expect((await terminal(deviceToken, m).get('/pos/terminal/settings').expect(200)).body.can.manage).toBe(true);
    await api(A).put('/pos/settings').send({ businessId: A.businessId, settings: {} }).expect(200);
  });

  it('D1-2: önceki adisyonlar sayfalı; tarih, personel, yöntem, masa ve durum süzgeçleri; detayda olaylar ve ödemeler', async () => {
    const s1 = await login(deviceToken, cashier.membershipId, '2580');
    const s2 = await login(deviceToken, waiter.membershipId, '736912');
    const made: any[] = [];
    for (let i = 0; i < 6; i++) made.push(await sale(s1, i % 2 ? card : cash, i + 1));
    made.push(await sale(s2, meal));
    // İptal edilen adisyon.
    const T = terminal(deviceToken, s1);
    let x = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    x = (await cmd(T, x, { type: 'ADD_ITEM', menuItemId: itemId })).ticket;
    x = (await cmd(T, x, { type: 'REMOVE_LINE', lineId: x.lines[0].id })).ticket;
    await cmd(T, x, { type: 'DISCARD' });

    // Sabit günler. Sıralamanın ikinci anahtarı adisyon numarası.
    await db.query(`UPDATE pos_tickets SET closed_at = CASE WHEN id = $1 THEN TIMESTAMP '2026-11-09 10:00:00'
      ELSE TIMESTAMP '2026-11-11 10:00:00' END WHERE account_id = $2 AND id = ANY($3::uuid[])`, [made[0].id, A.accountId, [...made.map(t => t.id), x.id]]);
    const R = terminal(deviceToken, s1);
    const history = (q: object) => R.get('/pos/receipts').query({ from: '2026-11-09', to: '2026-11-11', ...q });
    const p1 = (await history({ pageSize: 5 }).expect(200)).body;
    expect(p1).toMatchObject({ page: 1, pageSize: 5, total: 8, pages: 2 });
    expect(p1.rows).toHaveLength(5);
    expect(p1.rows[0]).toEqual(expect.objectContaining({ number: expect.any(Number), tableName: null, productTotal: expect.any(Number), total: expect.any(Number), paymentTotal: expect.any(Number), paymentDiff: 0 }));
    expect(p1.rows.find((r: any) => r.status === 'PAID').items[0]).toMatchObject({ name: 'Çay' });
    const p2 = (await history({ pageSize: 5, page: 2 }).expect(200)).body;
    expect(p2.rows).toHaveLength(3);
    expect(new Set([...p1.rows, ...p2.rows].map((r: any) => r.id)).size).toBe(8);
    expect(p1.summary).toMatchObject({ paidCount: 7 });

    // Yalnız bitiş günündeki satışlar.
    const today = p1.to;
    const onlyToday = (await history({ from: today, to: today }).expect(200)).body;
    expect(onlyToday.total).toBe(7);
    expect(onlyToday.rows.some((r: any) => r.id === made[0].id)).toBe(false);
    const twoDaysAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10);
    const old = (await history({ from: twoDaysAgo, to: twoDaysAgo }).expect(200)).body;
    expect(old.rows.map((r: any) => r.id)).toEqual([made[0].id]);
    // Personel, yöntem, durum, masa (masasız), numara.
    expect((await history({ staff: waiter.membershipId }).expect(200)).body.rows.map((r: any) => r.id)).toEqual([made[6].id]);
    expect((await history({ method: card.id }).expect(200)).body.total).toBe(3);
    const cancelled = (await history({ status: 'CANCELLED' }).expect(200)).body;
    expect(cancelled.rows.map((r: any) => r.id)).toEqual([x.id]);
    expect(cancelled.summary).toEqual({ paidCount: 0, total: 0, paidTotal: 0 });
    expect((await history({ table: 'QUICK' }).expect(200)).body.total).toBe(8);
    expect((await history({ table: randomUUID() }).expect(200)).body.total).toBe(0);
    expect((await history({ number: made[3].number }).expect(200)).body.rows.map((r: any) => r.id)).toEqual([made[3].id]);
    await history({ from: '13-12-2026' }).expect(400);
    await history({ from: '2026-02-30' }).expect(400);
    await history({ pageSize: 500 }).expect(400);

    // Detay: açan/kapatan, ödemeler, olaylar, çıkarılan kalemler; yetkiye göre işlemler.
    const d = (await R.get(`/pos/receipts/${made[2].id}`).expect(200)).body;
    expect(d).toMatchObject({ openedByName: 'Ayşe Kasa', closedByName: 'Ayşe Kasa', paymentNames: [cash.name], priceChanges: [], can: { reprint: true, reopen: false, refund: false } });
    expect(d.ticket.payments[0]).toMatchObject({ takenByName: 'Ayşe Kasa' });
    expect(d.events.map((e: any) => e.type)).toEqual(expect.arrayContaining(['ADD_ITEM', 'PAY']));
    expect(d.events.find((e: any) => e.type === 'PAY').label).toBe('Ödeme alındı');
    const dx = (await R.get(`/pos/receipts/${x.id}`).expect(200)).body;
    expect(dx.removedLines).toEqual([expect.objectContaining({ name: 'Çay', removedByName: 'Ayşe Kasa' })]);
    const sm = await login(deviceToken, manager.membershipId, '4826');
    expect((await terminal(deviceToken, sm).get(`/pos/receipts/${made[2].id}`).expect(200)).body.can).toMatchObject({ reopen: true, refund: true });
    // Başka şubenin adisyonu görünmez; oturumsuz 401.
    const kadikoy = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const kt = await pairedTerminal(A, kadikoy, 'Kadıköy kasa');
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '4826' }).expect(200);
    const owner = await invite('Personel', [{ branchId: kadikoy }], 'Kemal Kadıköy');
    await api(A).put(`/pos/staff/${owner.membershipId}/pin`).send({ pin: '5172' }).expect(200);
    const ks = await login(kt.deviceToken, owner.membershipId, '5172');
    await terminal(kt.deviceToken, ks).get(`/pos/receipts/${made[2].id}`).expect(404);
    expect((await terminal(kt.deviceToken, ks).get('/pos/receipts').query({ from: p1.from, to: p1.to }).expect(200)).body.total).toBe(0);
    await terminal(deviceToken).get('/pos/receipts').expect(401);
  });

  it('D1-2/11/13, A·S-06: aynı PIN iki hesapta bağımsız, yabancı oturum ve adisyon kullanılamaz', async () => {
    const other = await invite('Şube Müdürü', [{ branchId: B.branchId }], 'İkinci Yönetici', B);
    await api(B, B).put(`/pos/staff/${other.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    const b = await pairedTerminal(B, B.branchId);
    const direct = async (token: string) => (await terminal(token).post('/pos/session/pin').send({ pin: '2580' }).expect(200)).body;
    const aSession = await direct(deviceToken);
    const bSession = await direct(b.deviceToken);
    expect(aSession.staff.membershipId).toBe(cashier.membershipId);
    expect(bSession.staff.membershipId).toBe(other.membershipId);
    const foreign = terminal(b.deviceToken, bSession.sessionToken);
    expect((await del(bSession.sessionToken).expect(200)).body.ended).toBe(false);
    await foreign.get('/pos/session').expect(200);
    await terminal(deviceToken, bSession.sessionToken).get('/pos/receipts').expect(401);
    const t = await sale(aSession.sessionToken, cash);
    await foreign.get('/pos/receipts/' + t.id).expect(404);
    expect((await foreign.get('/pos/receipts').expect(200)).body.total).toBe(0);
    await foreign.put('/pos/daily-limits/' + itemId).send({ limits: Array(7).fill(1) }).expect(404);
    const local = terminal(deviceToken, aSession.sessionToken);
    await local.post('/pos/terminal/logout').expect(200);
    await local.get('/pos/session').expect(401);
    await foreign.get('/pos/session').expect(200);
  });

  it('D1-2: açık adisyon geçmişten okunamaz, kapanınca eski ve yeni fiyat ile neden görünür', async () => {
    const T = terminal(deviceToken, await login(deviceToken, manager.membershipId, '4826'));
    let t = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await T.get('/pos/receipts/' + t.id).expect(404);
    t = (await cmd(T, t, { type: 'ADD_ITEM', menuItemId: itemId })).ticket;
    t = (await cmd(T, t, { type: 'PRICE_OVERRIDE', lineId: t.lines[0].id, unitPrice: 1800, reason: 'Fiyat hatalı' })).ticket;
    await cmd(T, t, { type: 'PAY', paymentMethodId: cash.id, tendered: 1800 });
    const d = (await T.get('/pos/receipts/' + t.id).expect(200)).body;
    expect(d.priceChanges).toMatchObject([{ type: 'PRICE_OVERRIDE', payload: { from: 1500, to: 1800, reason: 'Fiyat hatalı' } }]);
  });

  it('A·S-04: yeni sipariş zili yalnız açık ayarda ve siparişin hesabında çalışır', async () => {
    const path = '/pos/terminal/delivery';
    const T = terminal(deviceToken, await login(deviceToken, manager.membershipId, '4826'));
    const device = await pairedTerminal(B, B.branchId, 'Zil deneme');
    const second = await invite('Şube Müdürü', [{ branchId: B.branchId }], 'Zil denetimi', B);
    await api(B, B).put('/pos/staff/' + second.membershipId + '/pin').send({ pin: '8263' }).expect(200);
    const U = terminal(device.deviceToken, await login(device.deviceToken, second.membershipId, '8263'));
    const { id } = (await T.post(path + '/orders').send({
      clientOpId: randomUUID(), orderType: 'TAKEAWAY', paymentChannel: 'CASH', items: [{ menuItemId: itemId, quantity: 1 }],
    }).expect(201)).body;
    expect((await T.get(path + '/inbox').expect(200)).body.orderBellIds).toEqual([]);
    for (const account of [A, B]) {
      await api(account, account).put('/pos/settings').send({ businessId: account.businessId, settings: { orderBell: true } }).expect(200);
    }
    expect((await T.get(path + '/inbox').expect(200)).body.orderBellIds).toEqual([id]);
    expect((await U.get(path + '/inbox').expect(200)).body.orderBellIds).toEqual([]);
  });

  it('A·S-06: günlük sınır yetki ister, iki terminal son ürünü paylaşamaz, çıkarma hakkı geri verir', async () => {
    const T = terminal(deviceToken, await login(deviceToken, manager.membershipId, '4826'));
    const second = await pairedTerminal(A, A.branchId, 'Sınır kasası');
    const U = terminal(second.deviceToken, await login(second.deviceToken, cashier.membershipId, '2580'));
    const id = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Sınırlı ürün', price: 500, taxRateBp: 1000 }).expect(201)).body.id;
    const path = '/pos/daily-limits/' + id;
    const limits = Array(7).fill(1);
    await U.put(path).send({ limits }).expect(403);
    await T.put(path).send({ limits: [1] }).expect(400);
    await T.put(path).send({ limits: [...limits.slice(1), -1] }).expect(400);
    await T.put(path).send({ limits }).expect(200);
    const item = async () => (await U.get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === id);
    expect(await item()).toMatchObject({ dailyLimits: limits, dailyRemaining: 1, soldOut: false });
    const clients = [T, U];
    const tickets = await Promise.all(clients.map(async c => (await c.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket));
    const added = await Promise.all(clients.map((c, i) => c.post('/pos/tickets/' + tickets[i].id + '/commands').send({
      type: 'ADD_ITEM', clientOpId: randomUUID(), version: tickets[i].version, menuItemId: id,
    })));
    expect(added.map(r => r.status).sort()).toEqual([200, 400]);
    expect(added.find(r => r.status === 400)!.body.code).toBe('POS_ITEM_UNAVAILABLE');
    expect(await item()).toMatchObject({ dailyRemaining: 0, soldOut: true });
    const k = added.findIndex(r => r.status === 200);
    const t = added[k].body.ticket;
    await cmd(clients[k], t, { type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: 2 }, 400);
    await cmd(clients[k], t, { type: 'REMOVE_LINE', lineId: t.lines[0].id });
    expect(await item()).toMatchObject({ dailyRemaining: 1, soldOut: false });
    await T.put(path).send({ limits: Array(7).fill(20) }).expect(200);
    const open = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const full = (await cmd(T, open, { type: 'ADD_ITEM', menuItemId: id, quantity: 20 })).ticket;
    expect((await cmd(T, full, { type: 'ADD_ITEM', menuItemId: id }, 400)).code).toBe('POS_ITEM_UNAVAILABLE');
    // Dünkü açık adisyon bugünkü hakkı tüketmez, yeni ürün eski satırla birleşmez.
    await db.query("UPDATE pos_ticket_lines SET created_at = created_at - interval '1 day' WHERE account_id = $1 AND id = $2", [A.accountId, full.lines[0].id]);
    expect(await item()).toMatchObject({ dailyRemaining: 20, soldOut: false });
    expect((await cmd(T, full, { type: 'SET_QUANTITY', lineId: full.lines[0].id, quantity: 21 }, 400)).code).toBe('POS_QUANTITY_INVALID');
    const updated = (await cmd(T, full, { type: 'ADD_ITEM', menuItemId: id })).ticket;
    expect(updated.lines).toHaveLength(2);
    expect(await item()).toMatchObject({ dailyRemaining: 19, soldOut: false });
    await T.put('/pos/stock-outs').send({ menuItemId: id, out: true }).expect(200);
    const today = updated.lines.find((line: { id: string }) => line.id !== full.lines[0].id);
    expect((await cmd(T, updated, { type: 'SET_QUANTITY', lineId: today.id, quantity: 2 }, 409)).code).toBe('POS_ITEM_UNAVAILABLE');
    expect(await item()).toMatchObject({ dailyRemaining: 19, manualSoldOut: true, soldOut: true });
    await T.put(path).send({ limits: Array(7).fill(0) }).expect(200);
    expect((await item()).soldOut).toBe(true);
    expect(await item()).not.toHaveProperty('dailyLimits');
  });

  it('A·S-06: her güne farklı sınır verilince yalnız bugünün sınırı uygulanır', async () => {
    const T = terminal(deviceToken, await login(deviceToken, manager.membershipId, '4826'));
    const id = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Günün çorbası', price: 500, taxRateBp: 1000 }).expect(201)).body.id;
    // Sınırlar Pazartesi'den başlar; bugünün sırası şube saatiyle (İstanbul) bulunur.
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', weekday: 'short' }).format(new Date());
    const today = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday);
    const limits = [2, 3, 4, 5, 6, 7, 8];
    const mine = limits[today];
    const put = (l: number[]) => T.put('/pos/daily-limits/' + id).send({ limits: l }).expect(200);
    const item = async () => (await T.get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === id);
    await put(limits);
    // Başka şubenin sınırı bu şubeye uygulanmaz.
    const moda = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Sınır şubesi' }).expect(201)).body.id;
    const panel = (await api(A).put(`/pos/menu/items/${id}/daily-limits`).send({ branchId: moda, limits: Array(7).fill(1) }).expect(200)).body.branches;
    expect(panel.map((b: any) => [b.branchId, b.remaining])).toEqual(expect.arrayContaining([[moda, 1], [A.branchId, mine]]));
    expect(await item()).toMatchObject({ dailyLimits: limits, dailyRemaining: mine, soldOut: false });
    const t = (await T.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect((await cmd(T, t, { type: 'ADD_ITEM', menuItemId: id, quantity: mine + 1 }, 400)).code).toBe('POS_ITEM_UNAVAILABLE');
    const full = (await cmd(T, t, { type: 'ADD_ITEM', menuItemId: id, quantity: mine })).ticket;
    expect(await item()).toMatchObject({ dailyRemaining: 0, soldOut: true });
    // Bugün sınırsız (0), diğer günler 1: ürün yeniden satılır.
    await put(limits.map((_, i) => (i === today ? 0 : 1)));
    expect((await item()).soldOut).toBe(false);
    await cmd(T, full, { type: 'ADD_ITEM', menuItemId: id });
  });

  it('kasada en çok kullanılan kart arkadaysa yer değiştirme önerilir; silinen ve internetten gelen ödeme sayılmaz', async () => {
    const second = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CARD', name: 'İkinci banka' }).expect(201)).body;
    const read = async () => (await api(A).get('/pos/payment-methods/usage').query({ businessId: A.businessId }).expect(200)).body;
    // Hızlı ödemesi kapalı kart adisyonda düğme değildir.
    await api(A).patch(`/pos/payment-methods/${second.id}`).send({ fastPayment: false }).expect(200);
    const before = await read();
    const was = before.uses.find((u: any) => u.id === card.id).count;
    const session = await login(deviceToken, cashier.membershipId, '2580');
    const sold = await sale(session, second);
    expect((await read()).uses.find((u: any) => u.id === second.id).count).toBe(1);
    await db.query('SET session_replication_role = replica');
    try {
      // Aynı ödemenin son 15 güne yayılmış 75 kopyası, 40 silinmiş ve 40 internetten gelen kopya.
      const copy = (n: number, set: Record<string, unknown>) => db.query(`
        INSERT INTO pos_ticket_payments SELECT (jsonb_populate_record(p, jsonb_build_object('id', gen_random_uuid(), 'client_op_id', null, 'created_at', p.created_at - make_interval(days => i % 15)) || $3::jsonb)).*
        FROM pos_ticket_payments p, generate_series(1, $2::int) i WHERE p.ticket_id = $1
          AND p.id = (SELECT id FROM pos_ticket_payments WHERE ticket_id = $1 ORDER BY created_at, id LIMIT 1)`, [sold.id, n, JSON.stringify(set)]);
      await copy(75, {});
      await copy(40, { voided_at: '2026-01-01T00:00:00' });
      await copy(40, { terminal_id: null });
    } finally { await db.query('SET session_replication_role = origin'); }
    expect(await read()).toMatchObject({ total: before.total + 76, swap: null });
    await api(A).patch(`/pos/payment-methods/${second.id}`).send({ fastPayment: true }).expect(200);
    await api(A).patch(`/pos/payment-methods/${card.id}`).send({ fastPayment: true }).expect(200);
    const now = await read();
    expect(now.uses.find((u: any) => u.id === second.id).count).toBe(76);
    expect(now).toMatchObject({ days: 30, swap: { reason: 'MAIN', from: card.id, to: second.id, fromCount: was, toCount: 76 } });
    const ids = now.uses.map((u: any) => u.id).map((id: string) => (id === card.id ? second.id : id === second.id ? card.id : id));
    expect((await api(A).put('/pos/payment-methods/order').send({ businessId: A.businessId, ids }).expect(200)).body.usage).toBe(true);
    expect((await read()).swap).toBeNull();
  });
});
