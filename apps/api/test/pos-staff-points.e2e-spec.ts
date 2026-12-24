/**
 * POS-5: personel puanı uçtan uca — panelde ürün puanı, kategoriye uygula
 * (önizleme), puan değişikliği geçmişi, cüzdan (günlük puan, puan verme);
 * satış ekranında PIN yolu (önce günlük puan, yetersiz 422
 * STAFF_POINTS_SHORT, personelin alamadığı ürün 422 STAFF_NOT_ALLOWED,
 * ödeme silinince puan geri), QR yolu uçtan uca (istek → /me onay →
 * complete → adisyon kapanır ve personel tüketimi raporuna düşer), şube
 * puanı yalnız ayar açıkken, staffNoFreeExtras, ciroda 0.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-5 personel puanı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let cashier: Person;
  let waiter: Person;
  let manager: Person;
  let deviceToken: string;
  let sC: string;
  let staffMethod: string;
  let cashMethod: string;
  let categoryId: string;
  const ids: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const C = () => terminal(deviceToken, sC);
  const pin = { staffMembershipId: '', staffPin: '2468' };
  const approve = () => ({ approval: { membershipId: manager.membershipId, pin: '8642' } });

  const policy = (extra: Record<string, unknown>) =>
    api(A)
      .put('/pos/ops/policy')
      .send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, ...extra })
      .expect(200);
  async function ticketWith(items: [string, number, object?][]) {
    let tk = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity, extra] of items) tk = (await cmd(C(), tk, { type: 'ADD_ITEM', menuItemId: id, quantity, ...(extra ?? {}) })).ticket;
    return (await C().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const wallet = async () => (await db.query(`SELECT balance, daily_used FROM pos_staff_points WHERE membership_id = $1`, [waiter.membershipId])).rows[0];
  const lineOf = (t: any, name: string) => t.lines.find((l: any) => l.name === name);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Puanlı Kafe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasiyer');
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Can Garson');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    pin.staffMembershipId = waiter.membershipId;
    for (const [p, code] of [[cashier, '1357'], [waiter, '2468'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin: code }).expect(200);
    categoryId = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'İçecek' }).expect(201)).body.id;
    const item = async (name: string, price: number, extra: object = {}) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price, taxRateBp: 1000, ...extra }).expect(201)).body.id;
    ids.cay = await item('Çay', 2_000, { menuCategoryId: categoryId });
    ids.su = await item('Su', 1_000, { menuCategoryId: categoryId });
    ids.tost = await item('Tost', 6_000);
    ids.kebap = await item('Kebap', 10_000);
    staffMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'STAFF_POINTS', name: 'Personel puanı' }).expect(201)).body.id;
    cashMethod = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sC = await login(deviceToken, cashier.membershipId, '1357');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('panel: ürün puanı, kategoriye uygula (önizleme yazmaz), puan değişikliği geçmişi', async () => {
    await api(A).put(`/pos-admin/staff-points/items/${ids.tost}`).send({ staffAllowed: true }).expect(400);
    expect((await api(A).put(`/pos-admin/staff-points/items/${ids.tost}`).send({ staffAllowed: true, staffPoints: 30 }).expect(200)).body).toMatchObject({ staffAllowed: true, staffPoints: 30 });
    const preview = (await api(A).post('/pos-admin/staff-points/apply-category').send({ businessId: A.businessId, categoryId, staffAllowed: true, staffPoints: 10, preview: true }).expect(200)).body;
    expect(preview).toMatchObject({ categoryName: 'İçecek', count: 2, total: 2 });
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_menu_items WHERE staff_allowed AND menu_category_id = $1`, [categoryId])).rows[0].n).toBe(0);
    expect((await api(A).post('/pos-admin/staff-points/apply-category').send({ businessId: A.businessId, categoryId, staffAllowed: true, staffPoints: 10 }).expect(200)).body.updated).toBe(2);
    const list = (await api(A).get('/pos-admin/staff-points/items').query({ businessId: A.businessId, categoryId }).expect(200)).body;
    expect(list.items.map((i: any) => [i.name, i.staffAllowed, i.staffPoints]).sort()).toEqual([['Su', true, 10], ['Çay', true, 10]].sort());
    const logs = (await api(A).get('/pos-admin/staff-points/logs').query({ businessId: A.businessId }).expect(200)).body.items;
    expect(logs).toHaveLength(3);
    expect(logs.find((l: any) => l.itemName === 'Tost')).toMatchObject({ fromPoints: null, toPoints: 30, fromAllowed: false, toAllowed: true, byName: expect.any(String) });
    // Satış ekranı personeli panel ucuna giremez.
    await kit.api(cashier).get('/pos-admin/staff-points/items').query({ businessId: A.businessId }).expect(403);
  });

  it('cüzdan: günlük puan ve puan verme; eksiye düşmez', async () => {
    await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 20 }).expect(200);
    const g = (await api(A).post(`/pos-admin/staff-points/wallets/${waiter.membershipId}/grant`).send({ businessId: A.businessId, points: 50, note: 'Aylık puan' }).expect(200)).body;
    expect(g).toMatchObject({ balance: 50, dailyPoints: 20, dailyLeft: 20, available: 70 });
    await api(A).post(`/pos-admin/staff-points/wallets/${waiter.membershipId}/grant`).send({ businessId: A.businessId, points: -51, note: 'x' }).expect(400);
    const ws = (await api(A).get('/pos-admin/staff-points/wallets').query({ businessId: A.businessId }).expect(200)).body.items;
    expect(ws.find((w: any) => w.membershipId === waiter.membershipId)).toMatchObject({ name: 'Can Garson', balance: 50, dailyPoints: 20, usedToday: 0 });
  });

  it('PIN yolu: önce günlük puan; alınamayan ürün 422; yetersiz 422; ödeme silinince puan geri; ciroda 0', async () => {
    const t = await ticketWith([[ids.tost, 1], [ids.kebap, 1]]);
    const el = (await C().get('/pos/staff-points/eligible').query({ ticketId: t.id }).expect(200)).body;
    expect(el.lines.find((l: any) => l.name === 'Tost')).toMatchObject({ eligible: true, pointsEach: 30, points: 30 });
    expect(el.lines.find((l: any) => l.name === 'Kebap')).toMatchObject({ eligible: false, blockedReason: 'NOT_ALLOWED' });
    const tost = lineOf(t, 'Tost');
    const kebap = lineOf(t, 'Kebap');
    expect((await cmd(C(), t, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: kebap.id }], ...pin }, 422)).code).toBe('STAFF_NOT_ALLOWED');
    expect((await cmd(C(), t, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: tost.id }], staffMembershipId: waiter.membershipId, staffPin: '0000' }, 403)).code).toBe('STAFF_PIN_INVALID');
    expect((await cmd(C(), t, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: tost.id }] }, 400)).code).toBe('STAFF_REQUIRED');
    const r = await cmd(C(), t, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: tost.id }], ...pin });
    expect(await wallet()).toEqual({ balance: 40, daily_used: 20 });
    const pay = r.ticket.payments.find((p: any) => p.kind === 'STAFF_POINTS');
    expect(pay).toMatchObject({ amount: 6_000, staffName: 'Can Garson' });
    // Silinince puan geri gelir (günlük puan aynı gün geri döner).
    await cmd(C(), r.ticket, { type: 'PAYMENT_VOID', paymentId: pay.id, reason: 'Yanlış yöntem', ...approve() });
    expect(await wallet()).toEqual({ balance: 50, daily_used: 0 });
    // Yetersiz puan: günlük 20 + biriken 50 = 70; üç tost 90 puan.
    const t2 = await ticketWith([[ids.tost, 3]]);
    const short = await cmd(C(), t2, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: lineOf(t2, 'Tost').id }], ...pin }, 422);
    expect(short).toMatchObject({ code: 'STAFF_POINTS_SHORT', required: 90, available: 70 });
    // Ödeme: tost puanla, kebap nakit → adisyon kapanır; satış kaydında ciro yalnız kebap.
    const got = (await C().get(`/pos/tickets/${t.id}`).expect(200)).body;
    let cur = got.ticket ?? got;
    cur = (await cmd(C(), cur, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: tost.id }], ...pin })).ticket;
    cur = (await cmd(C(), cur, { type: 'PAY', paymentMethodId: cashMethod })).ticket;
    expect(cur.status).toBe('PAID');
    const sale = (await db.query(`SELECT id, total FROM sales WHERE external_id = $1`, [t.id])).rows[0];
    expect(sale.total).toBe(10_000);
    const tostItem = (await db.query(`SELECT total, treat FROM sale_items WHERE sale_id = $1 AND name = 'Tost'`, [sale.id])).rows[0];
    expect(tostItem).toMatchObject({ total: 0, treat: true });
    const pays = (await db.query(`SELECT method FROM sale_payments WHERE sale_id = $1`, [sale.id]).catch(() => ({ rows: [] }))).rows;
    expect(pays.map((p: any) => p.method)).not.toContain('STAFF_POINTS');
  });

  it('QR yolu: istek → personel telefonundan onay → kasada tamamla; adisyon kapanır, rapora düşer', async () => {
    const t = await ticketWith([[ids.cay, 2]]);
    const req = (await C().post(`/pos/tickets/${t.id}/staff-purchase`).set('Host', 'pos.roofpos.com').send({ lines: [{ lineId: lineOf(t, 'Çay').id }] }).expect(200)).body;
    // Kasa roofpos.com'da açıksa personelin telefonu da orada açar; eski adreste oturumu yoktur.
    expect(req.qrText).toBe(`https://app.roofpos.com/m/puanim/onay/${req.token}`);
    expect(req).toMatchObject({ points: 20, amount: 4_000, url: `/m/puanim/onay/${req.token}` });
    expect(req.svg).toMatch(/^<svg/);
    expect((await C().get(`/pos/staff-purchases/${req.id}`).expect(200)).body.status).toBe('PENDING');
    expect((await C().post(`/pos/staff-purchases/${req.id}/complete`).expect(409)).body.code).toBe('STAFF_PURCHASE_NOT_CONFIRMED');
    const me = kit.api(waiter);
    const view = (await me.get(`/me/staff-points/purchases/${req.token}`).expect(200)).body;
    expect(view).toMatchObject({ required: 20, short: 0, ticketNumber: t.number, status: 'PENDING' });
    expect((await me.post(`/me/staff-points/purchases/${req.token}/confirm`).expect(200)).body.status).toBe('CONFIRMED');
    expect((await C().get(`/pos/staff-purchases/${req.id}`).expect(200)).body).toMatchObject({ status: 'CONFIRMED', staffName: 'Can Garson' });
    const done = await C().post(`/pos/staff-purchases/${req.id}/complete`).expect(200);
    expect(done.body.ticket.status).toBe('PAID');
    expect((await C().get(`/pos/staff-purchases/${req.id}`).expect(200)).body.status).toBe('COMPLETED');
    // Telefon ekranı: kalan puan, alınabilir ürünler ve eksik puan, son hareketler.
    const mine = (await me.get('/me/staff-points').expect(200)).body;
    expect(mine.available).toBe(70 - 30 - 20);
    expect(mine.items.find((i: any) => i.name === 'Tost')).toMatchObject({ points: 30, affordable: false, missing: 10 });
    expect(mine.items.find((i: any) => i.name === 'Çay')).toMatchObject({ points: 10, affordable: true, missing: 0 });
    expect(mine.transactions[0]).toMatchObject({ kind: 'SPEND', ticketNumber: t.number });
    // Personel tüketimi ve puan ile satışlar raporları; ciroda 0, maliyet notu.
    const rep = (await api(A).get('/pos-admin/reports/staff-consumption').query({ businessId: A.businessId }).expect(200)).body;
    expect(rep.rows).toEqual([expect.objectContaining({ label: 'Can Garson', quantity: 3, points: 50 })]);
    expect(rep.totals.revenue).toBe(0);
    expect(rep.note).toMatch(/stok modülü/);
    const byItem = (await api(A).get('/pos-admin/reports/staff-consumption').query({ businessId: A.businessId, groupBy: 'ITEM' }).expect(200)).body.rows;
    expect(byItem.map((r: any) => r.label).sort()).toEqual(['Tost', 'Çay']);
    const ps = (await api(A).get('/pos-admin/reports/point-sales').query({ businessId: A.businessId }).expect(200)).body;
    expect(ps.rows.find((r: any) => r.name === 'Çay')).toMatchObject({ staffName: 'Can Garson', quantity: 2, points: 20, listValue: 4_000 });
  });

  it('şube puanı yalnız işletme ayarı açıkken; staffNoFreeExtras ek ücretli seçeneği puanla aldırmaz', async () => {
    expect((await api(A).put(`/pos-admin/staff-points/items/${ids.cay}`).send({ branchId: A.branchId, staffPoints: 5 }).expect(409)).body.code).toBe('BRANCH_STAFF_POINTS_DISABLED');
    await policy({ branchStaffPoints: true });
    await api(A).put(`/pos-admin/staff-points/items/${ids.cay}`).send({ branchId: A.branchId, staffPoints: 5 }).expect(200);
    const t = await ticketWith([[ids.cay, 1]]);
    expect((await C().get('/pos/staff-points/eligible').query({ ticketId: t.id }).expect(200)).body.lines[0].pointsEach).toBe(5);
    // Şube fiyatı merkez fiyatına dönünce şubenin puanı durur; fiyat ve satış durumu varsayılana döner.
    const points = async () => (await C().get('/pos/staff-points/eligible').query({ ticketId: t.id }).expect(200)).body.lines[0].pointsEach;
    const branchPrice = (body: object) => api(A).put(`/pos/menu/items/${ids.cay}/branches/${A.branchId}`).send(body).expect(200);
    await branchPrice({ price: 2_500, available: false });
    expect((await branchPrice({ price: null, available: true })).body).toMatchObject({ price: null, available: true, effectivePrice: 2_000 });
    expect(await points()).toBe(5);
    await policy({ branchStaffPoints: false });
    expect((await C().get('/pos/staff-points/eligible').query({ ticketId: t.id }).expect(200)).body.lines[0].pointsEach).toBe(10);
    // Ek ücretli seçenek.
    const g = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Ekstra', minSelect: 0, maxSelect: 1, options: [{ name: 'Limon', priceDelta: 500 }] }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${ids.su}/option-groups`).send({ groupIds: [g] }).expect(200);
    const opt = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((x: any) => x.id === g).options[0].id;
    const t2 = await ticketWith([[ids.su, 1, { options: [{ optionId: opt }] }]]);
    await policy({ staffNoFreeExtras: true });
    const su = lineOf(t2, 'Su');
    const blocked = await cmd(C(), t2, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: su.id }], ...pin }, 422);
    expect(blocked).toMatchObject({ code: 'STAFF_NOT_ALLOWED', reason: 'EXTRAS' });
    await policy({ staffNoFreeExtras: false });
    expect((await cmd(C(), t2, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: su.id }], ...pin })).ticket.status).toBe('PAID');
  });
});
