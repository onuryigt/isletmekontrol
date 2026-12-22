/** Kioskta müşteri "burada ye" ya da "paket" seçer; adisyon, mutfak, kampanya, servis ücreti ve satış kaydı seçime uyar. */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120000);

describe('Kiosk sipariş türü', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, kiosk: ReturnType<DeliveryKit['kit']['terminal']>;
  const path = '/pos/qr/kiosk';
  const menu = { ...defaults.qr, published: true, orders: true, kiosk: true };
  const both = { ...menu, kioskOrderTypes: ['DINE_IN', 'TAKEAWAY'] };
  const start = async (type?: string) => (await kiosk.get(path + (type ? '?orderType=' + type : '')).expect(200)).body;
  const body = async (extra: object = {}) => {
    const m = await start();
    return { session: m.session, ticketToken: m.ticketToken, lines: [a.line], requestId: randomUUID(), ...extra };
  };
  const order = async (extra: object = {}, status = 201) => (await kiosk.post(path + '/order').send(await body(extra)).expect(status)).body;
  const ticketOf = async (id: string) => (await db.query(
    `SELECT t.id, t.number, t.order_type, t.channel, t.table_id, t.service_charge_type, t.service_charge_total AS service_charge, t.promo_discount, t.total, r.order_type AS asked
     FROM pos_qr_requests r JOIN pos_tickets t ON t.id = r.ticket_id WHERE r.id = $1`, [id])).rows[0];

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Kiosk türü');
    const { branchId, businessId } = a;
    const stationId = (await a.api.post('/pos/stations').send({ businessId, name: 'Hazırlık', isDefault: true }).expect(201)).body.id;
    await a.api.post('/pos/printers').send({ branchId, name: 'Hazırlık', kind: 'KDS', connection: 'NONE', stationId }).expect(201);
    const t = await a.kit.pairedTerminal(a.owner, branchId, 'Kiosk');
    const profile = (await a.api.post('/pos/terminal-profiles').send({ businessId, name: 'Kiosk', role: 'KIOSK' }).expect(201)).body;
    await a.api.patch('/pos/terminals/' + t.id).send({ profileId: profile.id }).expect(200);
    kiosk = a.kit.terminal(t.deviceToken);
    await a.save('/menu', menu);
    // Servis ücreti ve kampanya yalnız salonda: türün gerçekten kullanıldığını gösterir.
    await a.api.put('/pos/ops/policy').send({ businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: true, serviceChargeOrderTypes: ['DINE_IN'],
      allowedDiscountRates: [10], onlyDefinedDiscounts: false }).expect(200);
    await a.api.post('/pos/ops/promotions').send({ businessId, name: 'Salonda %5', effectType: 'PERCENT', effectValue: 500, orderTypes: ['DINE_IN'] }).expect(201);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('ayar yapılmamış işletme ve tür göndermeyen eski sayfa bugünkü gibi paket açar', async () => {
    expect((await start()).orderTypes).toEqual(['TAKEAWAY']);
    const t = await ticketOf((await order()).id);
    expect(t).toMatchObject({ order_type: 'TAKEAWAY', service_charge: 0, promo_discount: 0, total: 10000 });
    expect((await order({ orderType: 'DINE_IN' }, 400)).code).toBe('POS_KIOSK_TYPE_CLOSED');
  });

  it('burada ye: fiyat önizlemesi, adisyon, mutfak ve satış kaydı salona göre', async () => {
    await a.save('/menu', both);
    expect((await start()).orderTypes).toEqual(['DINE_IN', 'TAKEAWAY']);
    const dine = await body({ orderType: 'DINE_IN' });
    const quote = (await kiosk.post(path + '/quote').send(dine).expect(201)).body;
    expect(quote).toMatchObject({ subtotal: 10000, discount: 500, service: 950, total: 10450 });
    const take = (await kiosk.post(path + '/quote').send({ ...dine, orderType: 'TAKEAWAY' }).expect(201)).body;
    expect(take).toMatchObject({ discount: 0, service: 0, total: 10000 });
    const made = (await kiosk.post(path + '/order').send(dine).expect(201)).body;
    const t = await ticketOf(made.id);
    expect(t).toMatchObject({ order_type: 'DINE_IN', table_id: null, asked: 'DINE_IN', service_charge: 950, total: quote.total });
    expect((await db.query('SELECT order_type FROM pos_kitchen_orders WHERE ticket_id = $1', [t.id])).rows).toEqual([{ order_type: 'DINE_IN' }]);
    expect((await db.query('SELECT order_type FROM sales WHERE external_id = $1', [t.id])).rows).toEqual([{ order_type: 'DINE_IN' }]);
    // Aynı istek ikinci kez gelirse aynı sipariş; türü değiştirilmiş istek yeni sipariş gibi sayılmaz.
    expect((await kiosk.post(path + '/order').send(dine).expect(201)).body.id).toBe(made.id);
    await kiosk.post(path + '/order').send({ ...dine, orderType: 'TAKEAWAY' }).expect(409);
  });

  it('paket seçimi ve tür göndermeyen eski sayfa pakettir', async () => {
    for (const extra of [{ orderType: 'TAKEAWAY' }, {}]) {
      const t = await ticketOf((await order(extra)).id);
      expect(t).toMatchObject({ order_type: 'TAKEAWAY', service_charge: 0, total: 10000 });
      expect((await db.query('SELECT order_type FROM sales WHERE external_id = $1', [t.id])).rows).toEqual([{ order_type: 'TAKEAWAY' }]);
    }
  });

  it('menü fiyatı seçilen türün kampanyasıyla gelir', async () => {
    const price = async (type?: string) => (await start(type)).items.find((i: { id: string }) => i.id === a.item).price;
    expect(await price('DINE_IN')).toBe(9500);
    expect(await price('TAKEAWAY')).toBe(10000);
    expect(await price()).toBe(10000);
    await kiosk.get(path + '?orderType=DELIVERY').expect(400);
  });

  it('işletme tek tür sunabilir: seçim göndermeyen sayfa o türü alır, diğeri kapalıdır', async () => {
    // Yanıtı kaybolan sipariş tür kapandıktan sonra tekrar gelirse aynı sipariş döner; müşteri ikinci kez vermez.
    const lost = await body({ orderType: 'TAKEAWAY' });
    const made = (await kiosk.post(path + '/order').send(lost).expect(201)).body;
    await a.save('/menu', { ...menu, kioskOrderTypes: ['DINE_IN'] });
    expect((await start()).orderTypes).toEqual(['DINE_IN']);
    expect((await kiosk.post(path + '/order').send(lost).expect(201)).body.id).toBe(made.id);
    await order({ orderType: 'TAKEAWAY' }, 400);
    expect((await ticketOf((await order()).id)).order_type).toBe('DINE_IN');
    // Alanı bilmeyen eski ayar ekranı kaydedince seçim kaybolmaz.
    await a.save('/menu', menu);
    expect((await start()).orderTypes).toEqual(['DINE_IN']);
    await a.save('/menu', { ...menu, kioskOrderTypes: [] }, 400);
    await a.save('/menu', { ...menu, kioskOrderTypes: ['DELIVERY'] }, 400);
    await a.save('/menu', { ...menu, kioskOrderTypes: ['DINE_IN', 'DINE_IN'] }, 400);
  });
});
