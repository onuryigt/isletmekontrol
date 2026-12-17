import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { addDays, localClock, zonedInstant } from '../src/common/clock';
import { DeliveryClock } from '../src/pos/delivery/dispatch';
import { createTestApp, testEnv } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { kitchenItems } from './pos6-kit';

jest.setTimeout(120_000);

type BoardRow = {
  id: string; ticketId: string; channel: string; externalId: string; status: string;
  kitchenAt: string | null; remoteCancelled?: boolean; nextActions: string[];
};

describe('Pazaryeri iptalinin siparişe göre önceliği', () => {
  const env = process.env;
  const reason = 'Müşteri vazgeçti';
  const order = (externalId: string, promisedLocal?: string) => ({
    externalId, total: 10000, paymentChannel: 'ONLINE', courier: 'PLATFORM', orderType: 'DELIVERY',
    items: [{ code: 'PIDE', quantity: 1 }], ...(promisedLocal ? { promisedLocal } : {}),
  });
  let app: INestApplication;
  let a: DeliveryKit;
  let db: Client;
  let transport: jest.SpiedFunction<typeof fetch>;
  let offline = false;
  let batch: { orders: ReturnType<typeof order>[]; cancellations?: string[] };
  const posts: { externalId: string; action: string }[] = [];

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'bridge', DELIVERY_BRIDGE_ORIGIN: 'https://example.invalid' };
    transport = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      const match = /^https:\/\/example\.invalid\/v1\/([A-Z]+)\/([A-Z0-9]+)\/(health|orders|actions)$/.exec(String(url));
      if (!match) throw new Error('Sınama yalnız sentetik köprüye erişebilir.');
      const [, platform, remoteBranch, endpoint] = match;
      const base = { ok: true, platform, remoteBranch };
      if (init?.method === 'POST') {
        const { externalId, action } = JSON.parse(String(init.body));
        posts.push({ externalId, action });
        if (offline) throw new Error('Köprü bağlantısı kesildi.');
        return Response.json({ ...base, externalId, action });
      }
      if (offline) throw new Error('Köprü bağlantısı kesildi.');
      return Response.json(endpoint === 'orders' ? { ...base, ...batch } : base);
    });
    app = await createTestApp();
    a = await deliveryKit(app, 'İptal test işletmesi');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });

  beforeEach(() => {
    batch = { orders: [] };
    offline = false;
    posts.length = 0;
  });

  afterAll(async () => {
    try {
      await db?.end();
      await app?.close();
    } finally {
      transport?.mockRestore();
      process.env = env;
    }
  });

  const connect = (platform: string, remoteBranch = 'A1', autoAccept = false) =>
    a.platform({ platform, remoteBranch, autoAccept, key: 'mock-branch-token', mappings: [{ code: 'PIDE', itemId: a.item }] });
  const sync = (platform: string, status = 201) => a.post('/sync/' + platform, {}, status);
  const rows = async (platform: string, id: string): Promise<BoardRow[]> =>
    (await a.get()).body.orders.filter((r: BoardRow) => r.channel === platform && r.externalId === id);
  async function one(platform: string, externalId: string) {
    const found = await rows(platform, externalId);
    expect(found).toHaveLength(1);
    return found[0];
  }
  async function mark(platform: string, externalId: string) {
    batch = { orders: [], cancellations: [externalId] };
    expect((await sync(platform)).body.cancellations).toBe(1);
    expect((await sync(platform)).body.cancellations ?? 0).toBe(0);
  }

  it('önce gelen iptali eşzamanlı iki sorguda bir kez saklar, kesintiden sonra geç gelen siparişi onaylamaz', async () => {
    const platform = 'GETIR', id = 'CANCEL-FIRST';
    await connect(platform, 'A1', true);
    batch = { orders: [], cancellations: [id] };
    const results = await Promise.all([sync(platform), sync(platform)]);
    expect(results.map(r => r.body.cancellations ?? 0).sort()).toEqual([0, 1]);
    offline = true;
    await sync(platform, 502);
    offline = false;
    batch = { orders: [order(id)] };
    expect((await sync(platform)).body).toMatchObject({ imported: 0, duplicates: 1 });
    expect(await rows(platform, id)).toEqual([]);
    expect(posts).toEqual([]);

    // Aynı numara başka mağazanın siparişini engellememeli.
    await connect(platform, 'B2');
    expect((await sync(platform)).body.imported).toBe(1);
    const other = await one(platform, id);
    expect(other.remoteCancelled).not.toBe(true);
    expect(other.nextActions).toContain('approve');
    expect(posts).toEqual([]);
  });

  it('aynı yanıttaki iptal otomatik kabulden önce işlenir, ilgisiz sipariş kabul edilir', async () => {
    const platform = 'YEMEKSEPETI', id = 'ONE-BATCH';
    await connect(platform, 'A1', true);
    const broken = { ...order('VALID'), items: [{ code: 'UNKNOWN', quantity: 1 }] };
    batch = { orders: [order(id), broken], cancellations: [id] };
    expect((await sync(platform)).body).toMatchObject({ cancellations: 1, imported: 0, duplicates: 0 });
    expect(await rows(platform, id)).toEqual([]);
    expect(await rows(platform, 'VALID')).toEqual([]);
    expect(posts).toEqual([]);
    batch = { orders: [order(id), order('VALID')], cancellations: [id] };
    const next = (await sync(platform)).body;
    expect(next.cancellations ?? 0).toBe(0);
    expect(next.imported).toBe(1);
    expect(await rows(platform, id)).toEqual([]);
    expect(await one(platform, 'VALID')).toMatchObject({ status: 'ACCEPTED' });
    expect(posts).toEqual([{ externalId: 'VALID', action: 'approve' }]);
  });

  it('bekleyen siparişi yalnız gerekçeli yerel ret kapatır, köprüye işlem göndermez', async () => {
    const platform = 'MIGROS', id = 'PENDING-1';
    await connect(platform);
    batch = { orders: [order(id)] };
    await sync(platform);
    const pending = await one(platform, id);
    batch = { orders: [], cancellations: [id, ''] };
    await sync(platform, 502);
    expect((await one(platform, id)).remoteCancelled).not.toBe(true);
    await mark(platform, id);
    expect(await one(platform, id)).toMatchObject({
      id: pending.id, status: 'PENDING', remoteCancelled: true, nextActions: ['reject'], kitchenAt: null,
    });
    await a.act(pending.id, 'approve', { minutes: 15 }, 409);
    await a.act(pending.id, 'reject', {}, 400);
    offline = true;
    await a.act(pending.id, 'reject', { reason });
    expect(await one(platform, id)).toMatchObject({ status: 'REJECTED', nextActions: [] });
    expect(await kitchenItems(db, pending.ticketId)).toHaveLength(0);
    expect(posts).toEqual([]);
  });

  it('kabul edilmiş sipariş iptalinde iki eşzamanlı isteğin yalnız biri kapatır, mutfak kartı iptal olur', async () => {
    const platform = 'TRENDYOL', id = 'AFTER-APPROVAL';
    await connect(platform, 'A1', true);
    batch = { orders: [order(id)] };
    await sync(platform);
    const accepted = await one(platform, id);
    const terminal = await a.kit.pairedTerminal(a.owner, a.branchId, 'Paket mutfağı');
    const profile = await a.api.post('/pos/terminal-profiles')
      .send({ businessId: a.businessId, name: 'Paket ekranı', role: 'KDS' }).expect(201);
    await a.api.patch('/pos/terminals/' + terminal.id).send({ profileId: profile.body.id }).expect(200);
    const kds = a.kit.terminal(terminal.deviceToken);
    const active = async () => (await kds.get('/pos/kds/state').expect(200)).body.orders
      .find((o: { ticketId: string }) => o.ticketId === accepted.ticketId);
    const before = await active();
    expect(before).toMatchObject({ items: [{ status: 'SENT' }] });
    expect(before.remoteCancelled).not.toBe(true);
    await mark(platform, id);
    // Kasa henüz iptali kapatmadı. Ekran kartı göstermeli ama ilerletmemeli.
    const filtered = async () => (await a.t.get(a.root+'?filter=REMOTE_STOP&page=0').expect(200)).body;
    expect((await filtered()).orders).toMatchObject([{id:accepted.id,remoteCancelled:true}]);
    const stopped = await active();
    expect(stopped).toMatchObject({ id: before.id, remoteCancelled: true, items: [{ status: 'SENT' }] });
    const [item] = stopped.items;
    await kds.post('/pos/kds/items/' + item.id + '/status').send({ status: 'PREPARING', version: item.version }).expect(409);
    await kds.post('/pos/kds/bulk').send({ orderId: stopped.id, status: 'READY' }).expect(409);
    expect(await kitchenItems(db, accepted.ticketId)).toMatchObject([{ id: item.id, version: item.version, status: 'SENT' }]);
    expect(await one(platform, id)).toMatchObject({ status: 'ACCEPTED', remoteCancelled: true, nextActions: ['cancel'] });
    await a.act(accepted.id, 'prepared', {}, 409);
    await a.act(accepted.id, 'cancel', {}, 400);
    offline = true;
    const cancel = () => a.t.post(a.root + '/orders/' + accepted.id).send({ action: 'cancel', reason });
    const responses = await Promise.all([cancel(), cancel()]);
    expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await one(platform, id)).toMatchObject({ status: 'CANCELLED', nextActions: [] });
    expect(await kitchenItems(db, accepted.ticketId)).toMatchObject([{ status: 'VOIDED' }]);
    expect(await active()).toBeUndefined();
    expect((await filtered()).counts.REMOTE_STOP).toBe(0);
    expect((await a.t.get('/pos/tickets/' + accepted.ticketId).expect(200)).body).toMatchObject({ status: 'CANCELLED', payments: [] });
    expect(posts).toEqual([{ externalId: id, action: 'approve' }]);
  });

  it('zamanlı siparişte iptal işareti varken iki zamanlayıcı da hazırlığı başlatmaz', async () => {
    const platform = 'MIGROS', id = 'SCHEDULED';
    await connect(platform, 'A1', true);
    const timezone = (await a.get()).body.timezone;
    const day = addDays(localClock(new Date(), timezone).day, 1);
    const due = zonedInstant(day, 19 * 60 + 30, timezone);
    batch = { orders: [order(id, day + 'T19:30')] };
    await sync(platform);
    const accepted = await one(platform, id);
    expect(accepted).toMatchObject({ status: 'ACCEPTED', kitchenAt: null });
    await mark(platform, id);
    const clock = app.get(DeliveryClock);
    await Promise.all([clock.run(a.accountId, due), clock.run(a.accountId, due)]);
    expect(await one(platform, id)).toMatchObject({ remoteCancelled: true, kitchenAt: null, nextActions: ['cancel'] });
    expect(await kitchenItems(db, accepted.ticketId)).toHaveLength(0);
    expect(a.drivers.kitchenJobs.has(accepted.id)).toBe(false);
    await a.act(accepted.id, 'cancel', { reason });
    expect(posts).toEqual([{ externalId: id, action: 'approve' }]);
  });

  it('kurye yoldayken platform iptalinde müdür yalnız gerekçeli başarısız teslimat kaydeder, tahsilat ve dış istek oluşmaz', async () => {
    const platform = 'TRENDYOL', id = 'IN-TRANSIT';
    await connect(platform, 'A1', true);
    batch = { orders: [order(id)] };
    await sync(platform);
    const accepted = await one(platform, id);
    await a.act(accepted.id, 'prepared');
    await a.act(accepted.id, 'handover');
    await mark(platform, id);
    const sent = transport.mock.calls.length;
    offline = true;
    const payment = jest.spyOn(a.drivers.payment, 'collect');
    try {
      expect(await one(platform, id)).toMatchObject({ status: 'HANDOVER', remoteCancelled: true, nextActions: ['fail'] });
      await a.act(accepted.id, 'deliver', {}, 409);
      await a.act(accepted.id, 'fail', {}, 400);
      await a.act(accepted.id, 'fail', { reason: 'Platform iptali' });
      expect(await one(platform, id)).toMatchObject({ status: 'FAILED', reason: 'Platform iptali', nextActions: [] });
      expect((await a.t.get('/pos/tickets/' + accepted.ticketId).expect(200)).body)
        .toMatchObject({ status: 'CANCELLED', payments: [] });
      expect(payment).not.toHaveBeenCalled();
      expect(transport).toHaveBeenCalledTimes(sent);
    } finally {
      payment.mockRestore();
    }
  });
});
