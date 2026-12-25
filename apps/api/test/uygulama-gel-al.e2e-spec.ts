/** Üye uygulamasından gel-al: menüde görünen fiyat ve saat kuralı siparişte de geçer. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import request from 'supertest';
import { defaults } from '../src/pos/delivery/settings';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Üye uygulaması gel-al menüsü', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, session: string;
  const menu = { ...defaults.qr, published: true, orders: true };
  const product = (extra: object = {}) => ({ itemId: a.item, hidden: false, rank: 0, description: '', allergens: '', ...extra });
  const http = () => request(app.getHttpServer());
  const pickup = async () => (await http().get(`/mobile-app/pickup/${a.branchId}`).set('x-member-session', session).expect(200)).body;
  const send = async (kind: 'quote' | 'order', status: number, extra: object = {}) => {
    const { ticketToken } = await pickup();
    return (await http().post(`/mobile-app/pickup/${a.branchId}/${kind}`).set('x-member-session', session)
      .send({ session: randomUUID(), requestId: randomUUID(), ticketToken, lines: [a.line], ...extra }).expect(status)).body;
  };
  const orders = async () => (await db.query('SELECT count(*)::int AS n FROM mobile_orders WHERE account_id=$1', [a.accountId])).rows[0].n;

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Gel-al menüsü');
    await a.api.put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await a.api.put('/loyalty/program').send({ businessId: a.businessId, type: 'POINTS', active: true, name: 'Puan', earnRateBp: 500 }).expect(200);
    const { appToken } = (await a.api.get('/mobile-admin').query({ businessId: a.businessId }).expect(200)).body;
    session = (await http().post('/mobile-app/join').set('x-app-token', appToken).send({ name: 'Gel-al Üyesi', consent: true }).expect(201)).body.session;
    await a.save('/menu', menu);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('menüde ve hesapta görünen fiyat adisyona yazılır, uygulamadan ödenen tutar siparişle aynıdır', async () => {
    const target = 'item:' + a.item;
    await a.save('/prices', { channel: 'QR_ORDER', target, price: 9000 });
    await a.save('/prices', { channel: 'TAKEAWAY', target, price: 8000 });
    expect((await pickup()).items.find((i: { id: string }) => i.id === a.item).price).toBe(9000);
    expect((await send('quote', 200)).total).toBe(9000);
    for (const payMode of ['CASHIER', 'APP']) {
      const placed = await send('order', 201, { payMode });
      const { rows } = await db.query('SELECT t.total, t.channel FROM mobile_orders o JOIN pos_tickets t ON t.id=o.ticket_id WHERE o.id=$1', [placed.id]);
      expect(rows).toEqual([{ total: 9000, channel: 'TAKEAWAY' }]);
    }
    for (const channel of ['QR_ORDER', 'TAKEAWAY']) await a.save('/prices', { channel, target });
  });

  it('saati dışındaki ürün ve kapalı mutfak uygulamadan sipariş almaz', async () => {
    const before = await orders();
    const today = new Set([new Date().getUTCDay(), new Date(Date.now() + 3 * 3600_000).getUTCDay()].map((d) => d || 7));
    await a.save('/menu', { ...menu, products: [product({ days: [1, 2, 3, 4, 5, 6, 7].filter((d) => !today.has(d)) })] });
    for (const kind of ['quote', 'order'] as const) expect((await send(kind, 400)).message).toMatch(/yalnız şu saatlerde/);
    const hour = (plus: number) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() + plus * 3600_000));
    await a.save('/menu', { ...menu, start: hour(2), end: hour(4) });
    expect((await pickup()).open).toBe(false);
    for (const kind of ['quote', 'order'] as const) await send(kind, 403);
    expect(await orders()).toBe(before);
    await a.save('/menu', menu);
    await send('order', 201);
  });
});
