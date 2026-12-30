/** #622 bağımsız denetimi (6f68bf7e7'de üçü de kırılır). Önceden ödenen ürün paketi: satış hakkı doğurur, hak kaleme düşer, kalan hak satış kaydından hesaplanır. */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(240_000);

describe('Ürün paketi denetimi', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit;
  let ayse: string, mehmet: string, cash: string, pack: string, packItem: string, coffee: string, tea: string;
  const AYSE = '05321120001', MEHMET = '05321120002';
  const P = '/pos/packages';
  const member = async (k: DeliveryKit, name: string, phone: string) => (await k.api.post('/loyalty/members').send({ businessId: k.businessId, name, phone, consent: true }).expect(201)).body.id as string;
  const item = async (name: string, price: number) => (await a.api.post('/pos/menu/items').send({ businessId: a.businessId, name, price, taxRateBp: 1000 }).expect(201)).body.id as string;
  const cmd = async (t: any, body: Record<string, unknown>) => (await a.kit.cmd(a.t, t, body)).ticket;
  const raw = (t: any, body: object) => a.t.post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body });
  const open = async (customer: string | null, ...items: [string, number][]) => {
    let t = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    if (customer) t = await cmd(t, { type: 'SET_CUSTOMER', customer });
    for (const [menuItemId, quantity] of items) t = await cmd(t, { type: 'ADD_ITEM', menuItemId, quantity });
    return t;
  };
  const pay = (t: any) => cmd(t, { type: 'PAY', paymentMethodId: cash });
  const sell = async (customer = AYSE, n = 1) => pay(await open(customer, [packItem, n]));
  const offers = async (t: any) => (await a.t.get('/pos/terminal/packages').query({ ticketId: t.id }).expect(200)).body;
  const grants = async (q: object = {}) => (await a.api.get(`${P}/grants`).query({ businessId: a.businessId, ...q }).expect(200)).body;
  const code = async (t: any, body: object) => { const r = await raw(t, body); return [r.status, r.body.code]; };
  const fresh = async (t: any) => (await a.t.get(`/pos/tickets/${t.id}`).expect(200)).body;
  const reset = async () => { await db.query('DELETE FROM pos_package_grants WHERE business_id = $1', [a.businessId]); await db.query('UPDATE pos_ticket_lines SET package_grant_id = NULL WHERE account_id = $1', [a.accountId]); };
  const body = (over: object = {}) => ({ businessId: a.businessId, menuItemId: packItem, itemIds: [coffee], categoryIds: [], quantity: 3, dailyLimit: null, validDays: 30, ...over });

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Paketli Kahveci');
    b = await deliveryKit(app, 'Paketsiz Kahveci');
    for (const k of [a, b]) await k.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    ayse = await member(a, 'Ayşe Deneme', AYSE);
    mehmet = await member(a, 'Mehmet Deneme', MEHMET);
    cash = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    [packItem, coffee, tea] = [await item('3 kahve paketi', 12_000), await item('Kahve', 6_000), await item('Çay', 2_000)];
    pack = (await a.api.post(P).send(body()).expect(201)).body.id;
  });
  beforeEach(reset);
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('iki paketten biri başka adisyona taşınıp iptal edilince kullanılmış hakkın parası geri verilmez', async () => {
    const sale = await sell(AYSE, 2);
    const id = (await grants()).grants[0].id;
    const c = await open(AYSE, [coffee, 4]);
    await cmd(c, { type: 'USE_PACKAGE', lineId: c.lines[0].id, packageGrantId: id });
    let t = await fresh(await cmd(await fresh(sale), { type: 'REOPEN', reason: 'Ödeme düzeltme' }));
    for (const p of t.payments.filter((x: any) => x.status === 'SUCCESS')) t = await cmd(t, { type: 'PAYMENT_VOID', paymentId: p.id, reason: 'Yanlış yöntem' });
    const other = await open(AYSE, [tea, 1]);
    const moved = await raw(t, { type: 'MOVE_LINES', targetTicketId: other.id, lines: [{ lineId: t.lines[0].id, quantity: 1 }] });
    if (moved.status === 200) {
      const o = await fresh(other);
      await raw(o, { type: 'VOID_LINE', lineId: o.lines.find((l: any) => l.name === '3 kahve paketi').id, reason: 'Yanlış giriş' });
    }
    for (const x of [sale, other]) { const f = await fresh(x); if (f.status === 'OPEN') await pay(f); }
    const all = (await grants()).grants;
    expect(all.reduce((n: number, g: any) => n + g.used, 0)).toBeLessThanOrEqual(all.reduce((n: number, g: any) => n + g.total, 0));
  });

  it.each([0.5, 1.5])('%s adet paket satılınca para alınıp hakkı eksik bırakılmaz', async (n) => {
    const t = await open(AYSE, [packItem, 1]).catch(() => null);
    const r = await raw(t, { type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: n });
    if (r.status !== 200) return;
    const paid = await raw(r.body.ticket, { type: 'PAY', paymentMethodId: cash });
    if (paid.status !== 200) return;
    expect((await grants()).grants[0].total).toBe(3 * n);
  });

  it('iade ile hak kullanımı aynı anda gelince biri nedenini söyleyerek reddedilir, kilitlenip 503 vermez', async () => {
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      await reset();
      const sale = await fresh(await sell());
      const id = (await grants()).grants[0].id;
      const c = await open(AYSE, [coffee, 1]);
      const r = await Promise.all([raw(sale, { type: 'REFUND', reason: 'Müşteri iade etti' }), raw(c, { type: 'USE_PACKAGE', lineId: c.lines[0].id, packageGrantId: id })]);
      seen.push(r.map((x) => x.status).sort().join('/'));
    }
    expect(new Set(seen)).toEqual(new Set(['200/409']));
  });
});
