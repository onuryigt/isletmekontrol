import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { addDays, localClock, zonedInstant } from '../src/common/clock';
import { DeliveryClock } from '../src/pos/delivery/dispatch';
import { defaults } from '../src/pos/delivery/settings';
import { connectionId, deliveryDemoEnabled, FakeProvider } from '../src/pos/delivery/drivers';
import { createTestApp, testEnv } from './helpers';
import { kitchenItems, printJobs } from './pos6-kit';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('Dört yemek kanalında yerel örnek sipariş', () => {
  const channels = ['YEMEKSEPETI', 'GETIR', 'MIGROS', 'TRENDYOL'];
  const reason = 'Ürün tükendi';
  const env = process.env;
  let app: INestApplication;
  let a: DeliveryKit;
  let db: Client;
  let network: jest.SpiedFunction<typeof fetch>;

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'fake' };
    expect(deliveryDemoEnabled()).toBe(true);
    // Pazaryeri köprüsü fetch kullanır. Yanlış sürücüye düşülürse istek dışarı çıkmadan durur.
    network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Bu sınamada dış bağlantı yasak.'));
    app = await createTestApp();
    a = await deliveryKit(app, 'Örnek paket laboratuvarı');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    for (const platform of channels) {
      await a.platform({ platform, mappings: [{ code: 'PIDE', itemId: a.item }] });
    }
  });

  afterAll(async () => {
    try {
      await db?.end();
      await app?.close();
      expect(network).not.toHaveBeenCalled();
    } finally {
      network?.mockRestore();
      process.env = env;
    }
  });

  const pull = (platform: string, externalId: string) => a.post('/pull', a.order({
    platform, externalId, productCode: 'PIDE', orderType: 'DELIVERY', paymentChannel: 'ONLINE', courier: 'PLATFORM',
    items: [{ menuItemId: randomUUID(), quantity: 1, note: 'Acısız' }],
  }));
  const row = async (id: string) => (await a.get()).body.orders.find((o: { id: string }) => o.id === id);
  const actions = (platform: string, externalId: string) => {
    const prefix = connectionId(a, platform) + ':' + externalId + ':';
    return a.drivers.actions.filter(action => action.startsWith(prefix)).map(action => action.slice(prefix.length));
  };

  it.each(channels)('%s eşzamanlı tekrar, tek kabul, gerekçeli iptal ve ret', async platform => {
    const provider = jest.spyOn(a.drivers, 'platform');
    const kitchen = jest.spyOn(a.drivers.kitchen, 'send');
    try {
      // Aynı dış numara farklı kanallarda farklı siparişleri temsil eder.
      const externalId = 'SIP-001';
      const responses = await Promise.all([pull(platform, externalId), pull(platform, externalId)]);
      expect(responses.map(r => r.body.duplicate).sort()).toEqual([false, true]);
      const { id, ticketId } = responses.find(r => !r.body.duplicate)!.body;
      expect(responses.every(r => r.body.id === id)).toBe(true);
      expect(await row(id)).toMatchObject({
        channel: platform, externalId, ticketId, status: 'PENDING', kitchenAt: null, total: 10000,
        courier: 'PLATFORM', paymentChannel: 'ONLINE', lines: [expect.objectContaining({ name: 'Örnek ürün', note: 'Acısız' })],
      });
      expect(kitchen).not.toHaveBeenCalled();
      expect(await kitchenItems(db, ticketId)).toHaveLength(0);
      await a.act(id, 'approve');
      await a.act(id, 'approve', {}, 409);
      expect(await row(id)).toMatchObject({ status: 'ACCEPTED', kitchenAt: expect.any(String), timeSource: 'ESTIMATED' });
      expect(kitchen).toHaveBeenCalledTimes(1);
      expect(await kitchenItems(db, ticketId)).toMatchObject([{ status: 'SENT', quantity: 1, name: 'Örnek ürün' }]);
      expect(kitchen).toHaveBeenCalledWith(expect.objectContaining({ id, ticketId }));
      await a.act(id, 'cancel', { reason: 'Geçersiz neden' }, 400);
      await a.act(id, 'cancel', { reason });
      await a.act(id, 'cancel', { reason }, 409);
      expect((await pull(platform, externalId)).body).toMatchObject({ id, duplicate: true });
      expect(await row(id)).toMatchObject({ status: 'CANCELLED', reason, nextActions: [] });
      expect(actions(platform, externalId)).toEqual(['approve:15', 'cancel:' + reason]);
      expect(await kitchenItems(db, ticketId)).toMatchObject([{ status: 'VOIDED' }]);

      const rejected = (await pull(platform, 'SIP-002')).body;
      await a.act(rejected.id, 'reject', {}, 400);
      await a.act(rejected.id, 'reject', { reason });
      await a.act(rejected.id, 'approve', {}, 409);
      expect(await row(rejected.id)).toMatchObject({ status: 'REJECTED', kitchenAt: null, reason, nextActions: [] });
      expect(await kitchenItems(db, rejected.ticketId)).toHaveLength(0);
      expect(actions(platform, 'SIP-002')).toEqual(['reject:' + reason]);
      expect(kitchen).toHaveBeenCalledTimes(1);
      for (const ticket of [ticketId, rejected.ticketId]) {
        expect((await a.t.get('/pos/tickets/' + ticket).expect(200)).body).toMatchObject({ status: 'CANCELLED', payments: [] });
      }
      const saved = await db.query('SELECT delivery_id FROM pos_external_orders WHERE branch_id = $1 AND platform = $2', [a.branchId, platform]);
      expect(saved.rows.map(r => r.delivery_id).sort()).toEqual([id, rejected.id].sort());
      expect(provider).toHaveBeenCalled();
      for (const result of provider.mock.results) expect(result.value).toBeInstanceOf(FakeProvider);
      expect(network).not.toHaveBeenCalled();
    } finally {
      provider.mockRestore();
      kitchen.mockRestore();
    }
  });

  it.each(channels)('%s otomatik onaydan teslimata kadar tek online tahsilat oluşturur', async platform => {
    await a.platform({ platform, autoAccept: true, mappings: [{ code: 'PIDE', itemId: a.item }] });
    const externalId = 'SIP-003';
    const { id, ticketId } = (await pull(platform, externalId)).body;
    expect((await pull(platform, externalId)).body).toMatchObject({ id, duplicate: true });
    expect(await row(id)).toMatchObject({ status: 'ACCEPTED', kitchenAt: expect.any(String) });
    await a.act(id, 'prepared');
    await a.act(id, 'handover');
    await a.act(id, 'deliver');
    await a.act(id, 'deliver', {}, 409);
    expect(actions(platform, externalId)).toEqual(['approve:15', 'prepared', 'handover', 'deliver']);
    expect(await row(id)).toMatchObject({ status: 'DELIVERED', collected: true, nextActions: [] });
    expect((await a.t.get('/pos/tickets/' + ticketId).expect(200)).body).toMatchObject({
      status: 'PAID', paidTotal: 10000, remaining: 0,
      payments: [{ kind: 'ONLINE', source: 'DELIVERY', status: 'SUCCESS', amount: 10000 }],
    });
    expect(network).not.toHaveBeenCalled();
  });

  it('zamanlanan gel-al siparişi iki taramada bir kez istasyona gider, kapalı onay fişi iptal fişini engellemez', async () => {
    const { businessId, branchId } = a;
    const stationId = (await a.api.post('/pos/stations').send({ businessId, name: 'Pide fırını' }).expect(201)).body.id;
    await a.api.put('/pos/routes').send({ businessId, items: [{ menuItemId: a.item, stationIds: [stationId] }] }).expect(200);
    await a.api.post('/pos/printers').send({ branchId, stationId, name: 'Örnek fırın', connection: 'CLOUD' }).expect(201);
    await a.save('/settings', { ...defaults.branch, scheduledOrders: true, printOnAccept: false });
    const zone = (await a.get()).body.timezone;
    const day = addDays(localClock(new Date(), zone).day, 1);
    const due = zonedInstant(day, 19 * 60, zone);
    const { id, ticketId } = (await a.post('/orders', a.order({ promisedLocal: day + 'T19:30' }))).body;
    await a.act(id, 'approve', { minutes: 30 });
    expect(await row(id)).toMatchObject({ timeSource: 'CHOSEN' });
    const clock = app.get(DeliveryClock);
    await clock.run(a.accountId, new Date(+due - 1));
    expect(await kitchenItems(db, ticketId)).toHaveLength(0);
    await Promise.all([clock.run(a.accountId, due), clock.run(a.accountId, due)]);
    expect(await kitchenItems(db, ticketId)).toMatchObject([{ status: 'SENT', station_id: stationId }]);
    expect(await printJobs(db, ticketId)).toHaveLength(0);
    expect((await db.query('SELECT order_type FROM pos_kitchen_orders WHERE ticket_id=$1', [ticketId])).rows).toEqual([{ order_type: 'PICKUP' }]);
    await a.act(id, 'cancel', { reason });
    expect(await kitchenItems(db, ticketId)).toMatchObject([{ status: 'VOIDED', station_id: stationId }]);
    expect(await printJobs(db, ticketId)).toMatchObject([{ kind: 'VOID', printer: 'Örnek fırın' }]);
  });

  it('paket iptalinin listeden seçilen sebebi, kasada elle yazılmış gibi önerilmez', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const o = (await a.post('/orders', a.order())).body;
      if ((await row(o.id)).status === 'PENDING') await a.act(o.id, 'approve');
      await a.act(o.id, 'cancel', { reason });
      ids.push(o.ticketId);
    }
    await db.query('SET session_replication_role = replica');
    for (const [i, id] of ids.entries()) await db.query('UPDATE pos_ticket_events SET created_at = created_at - make_interval(days => $2) WHERE ticket_id = $1', [id, i]);
    await db.query('SET session_replication_role = DEFAULT');
    expect((await db.query("SELECT DISTINCT payload->>'reason' AS reason, payload->>'note' AS note FROM pos_ticket_events WHERE ticket_id = ANY($1) AND type = 'CANCEL_TICKET'", [ids])).rows).toEqual([{ reason: 'Diğer', note: reason }]);
    expect((await a.api.get('/pos/ops/reasons/suggestions').query({ businessId: a.businessId }).expect(200)).body).toEqual({ days: 90, suggestions: [], unused: [] });
  });
});
