/** İşletmenin kendi satış kanalından gelen telefon siparişi: tür seçilir, fiyat o türün listesinden gelir. */
import type { INestApplication } from '@nestjs/common';

import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(180_000);

describe('kendi kanaldan paket siparişi', () => {
  let app: INestApplication;
  let k: DeliveryKit;
  beforeAll(async () => {
    app = await createTestApp();
    k = await deliveryKit(app, 'Kanal Kafe');
  });
  afterAll(async () => app?.close());

  it('siparişte tür seçilir, fiyatı listeden gelir, panoda ve adisyonda kendi adıyla görünür', async () => {
    await k.api.put('/pos/settings').send({ businessId: k.businessId, settings: { orderTypes: ['Wolt'] } }).expect(200);
    await k.t.get('/pos/menu/terminal').query({ areaPrices: '1', typePrices: '1' }).expect(200);
    const list = (await k.api.post('/pos-admin/price-lists').send({ businessId: k.businessId, name: 'Wolt' }).expect(201)).body;
    await k.api.put(`/pos-admin/price-lists/${list.id}/prices`).send({ prices: [{ target: `item:${k.item}`, price: 12_500 }] }).expect(200);
    await k.api.put(`/pos-admin/price-lists/${list.id}/links`).send({ branchIds: [], areaIds: [], orderTypes: ['Wolt'] }).expect(200);

    expect((await k.get()).body.acceptsTypeName).toBe(true);
    expect((await k.post('/orders', k.order({ typeName: 'Uydurma' }), 400)).body.code).toBe('POS_ORDER_TYPE_INVALID');
    const wolt = k.order({ typeName: 'wolt' });
    const made = (await k.post('/orders', wolt)).body;
    expect(made.total).toBe(12_500);
    expect((await k.post('/orders', wolt)).body).toMatchObject({ id: made.id, duplicate: true });
    const plain = (await k.post('/orders', k.order())).body;
    expect(plain.total).toBe(10_000);
    const { orders } = (await k.get()).body;
    expect(orders.find((o: { id: string }) => o.id === made.id).typeName).toBe('Wolt');
    expect(orders.find((o: { id: string }) => o.id === plain.id).typeName).toBeNull();
    expect((await k.t.get(`/pos/tickets/${made.ticketId}`).expect(200)).body.typeName).toBe('Wolt');
  });
});
