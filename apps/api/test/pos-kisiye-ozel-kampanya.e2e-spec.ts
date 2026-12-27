/** Kişiye özel indirim: yalnız seçilen üyede uygulanır, dönemlik hakkı ve kalanı görünür. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { as } from './helpers';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Kişiye özel kampanya', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let ayse: string, mehmet: string, promo: string;
  const AYSE = '05321110001', MEHMET = '05321110002';
  const PROMOS = '/pos/ops/promotions';
  const body = () => ({ businessId: a.businessId, name: 'Ayşe Hanım indirimi', effectType: 'PERCENT', effectValue: 2000, scope: 'TICKET', customerLimit: 1, customerLimitDays: 30, memberIds: [ayse] });
  const member = async (k: DeliveryKit, name: string, phone: string) => (await k.api.post('/loyalty/members').send({ businessId: k.businessId, name, phone, consent: true }).expect(201)).body.id as string;
  const open = async (customer?: string) => {
    let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await a.kit.cmd(a.t, t, { type: 'ADD_ITEM', menuItemId: a.item, quantity: 1 })).ticket;
    return customer ? (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer })).ticket : t;
  };
  const pay = (t: any) => a.kit.cmd(a.t, t, { type: 'PAY', paymentMethodId: cash });
  const rights = async (id: string) => (await a.api.get(`${PROMOS}/members/${id}`).expect(200)).body;
  let cash: string;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Özel işletme');
    b = await deliveryKit(app, 'Özel rakip');
    for (const k of [a, b]) await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    ayse = await member(a, 'Ayşe Deneme', AYSE);
    mehmet = await member(a, 'Mehmet Deneme', MEHMET);
    cash = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    promo = (await a.api.post(PROMOS).send(body()).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('yalnız o üyede uygulanır; müşteri değişince kalkar', async () => {
    expect((await open()).total).toBe(10000);
    let t = await open(MEHMET);
    expect(t.total).toBe(10000);
    expect(JSON.stringify(t.promotions)).toContain('Bu müşteriye tanımlı değil.');
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: AYSE })).ticket;
    expect(t.total).toBe(8000);
    t = (await a.kit.cmd(a.t, t, { type: 'SET_CUSTOMER', customer: MEHMET })).ticket;
    expect(t.total).toBe(10000);
  });

  it('dönemlik hak kullanılınca biter; kalan hak panelde ve kasada görünür', async () => {
    expect(await rights(ayse)).toMatchObject({ member: { id: ayse, name: 'Ayşe Deneme' }, promotions: [{ id: promo, personal: true, limit: 1, limitDays: 30, used: 0, left: 1 }] });
    expect((await rights(mehmet)).promotions).toEqual([]);
    const t = await open(AYSE);
    const seen = (await a.t.get('/pos/terminal/promotions').query({ ticketId: t.id }).expect(200)).body;
    expect(seen.customerRights).toMatchObject([{ id: promo, left: 1 }]);
    expect((await a.t.get('/pos/terminal/promotions').expect(200)).body.customerRights).toEqual([]);
    await pay(t);
    expect((await rights(ayse)).promotions).toMatchObject([{ used: 1, left: 0 }]);
    const second = await open(AYSE);
    expect(second.total).toBe(10000);
    expect((await a.t.get('/pos/terminal/promotions').query({ ticketId: second.id }).expect(200)).body.customerRights).toMatchObject([{ used: 1, left: 0 }]);
    // Dönem geçince hak yenilenir.
    await db.query(`UPDATE pos_tickets SET closed_at = now() - interval '31 days' WHERE id = $1`, [t.id]);
    expect((await rights(ayse)).promotions).toMatchObject([{ used: 0, left: 1 }]);
    expect((await open(AYSE)).total).toBe(8000);
  });

  it('listede üye adı görünür; alanı bilmeyen eski ekran kaydedince indirim herkese açılmaz', async () => {
    const row = async () => (await a.api.get(`${PROMOS}/${promo}`).expect(200)).body.promotion;
    expect(await row()).toMatchObject({ memberIds: [ayse], members: [{ id: ayse, name: 'Ayşe Deneme' }] });
    const { memberIds: _m, businessId: _b, ...old } = body();
    await a.api.put(`${PROMOS}/${promo}`).send(old).expect(200);
    expect(await row()).toMatchObject({ memberIds: [ayse] });
    // Kesintide kasa üyeyi doğrulayamaz: kampanya sınırlı ve müşterili gider, üye kimliği gitmez.
    const rule = (await a.t.get('/pos/terminal/ops').expect(200)).body.autoPromotions.items.find((p: { id: string }) => p.id === promo);
    expect(rule).toMatchObject({ requireCustomer: true, usageLimit: 1_000_000_000 });
    expect(JSON.stringify(rule)).not.toContain(ayse);
    // Deneme ekranı.
    const sim = async (extra: object) => (await a.api.post(`${PROMOS}/simulate`).send({ businessId: a.businessId, lines: [{ itemId: a.item, quantity: 1 }], ...extra }).expect(200)).body.totals.total;
    expect([await sim({ memberId: ayse }), await sim({ memberId: mehmet }), await sim({ hasCustomer: true })]).toEqual([8000, 10000, 10000]);
  });

  it('başka işletmenin üyesi yazılamaz ve görülemez; silinen üyenin kampanyası kimseye açılmaz', async () => {
    const foreign = await member(b, 'Yabancı Üye', AYSE);
    await a.api.post(PROMOS).send({ ...body(), name: 'Sızma', memberIds: [foreign] }).expect(400);
    await a.api.get(`${PROMOS}/members/${foreign}`).expect(404);
    const staff = await a.kit.invite('Personel', [{ branchId: a.branchId }], 'Özel Personel');
    await as(app, staff.token, a.accountId).get(`${PROMOS}/members/${ayse}`).expect(403);
    await db.query(`UPDATE loyalty_members SET deleted_at = now(), archived_at = now(), phone_hash = NULL WHERE id = $1`, [ayse]);
    for (const c of [undefined, AYSE, MEHMET]) expect((await open(c)).total).toBe(10000);
    await a.api.get(`${PROMOS}/members/${ayse}`).expect(404);
    const { businessId: _b, ...edit } = body();
    await a.api.put(`${PROMOS}/${promo}`).send({ ...edit, effectValue: 1500 }).expect(200);
  });
});
