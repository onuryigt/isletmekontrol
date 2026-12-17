import type { INestApplication } from '@nestjs/common';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';
import { marketplaces } from '../src/pos/delivery/bridge';

describe('Pazaryeri köprüsü ile şubeye sipariş alma', () => {
  let app: INestApplication, a: DeliveryKit;
  const env = process.env;
  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER:'bridge', DELIVERY_BRIDGE_ORIGIN:'https://example.invalid' };
    app = await createTestApp();
    a = await deliveryKit(app);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { process.env = env; await app?.close(); });

  it.each(marketplaces)('%s ürün eşleme, toplam doğrulama ve tekrar engelleme', async platform => {
    let total = 9999;
    const transport = jest.spyOn(global,'fetch').mockImplementation(async (url,init) => {
      const orders = [{total,externalId:'SAME-ID',paymentChannel:'ONLINE',courier:'PLATFORM',
        orderType:'DELIVERY',items:[{code:'pide',quantity:1}]}];
      expect(init?.method).toBe('GET');
      expect(String(url)).toMatch(new RegExp('/'+platform+'/A1/(health|orders)$'));
      return Response.json({ok:true,platform,remoteBranch:'A1',orders});
    });
    await a.platform({platform,remoteBranch:'A1',key:'mock-branch-token',mappings:[{code:'pide',itemId:a.item}]});
    const route = '/sync/'+platform;
    await a.post(route,{},409);
    total = 10000;
    expect((await a.post(route,{})).body).toEqual({imported:1,duplicates:0});
    expect((await a.post(route,{})).body).toEqual({imported:0,duplicates:1});
    expect(transport).toHaveBeenCalledTimes(4);
  });

  it('iki eşzamanlı sorgu ve kayıp kabul yanıtında tek bekleyen sipariş saklar, otomatik olarak tekrar göndermez', async () => {
    const platform = 'GETIR';
    const route = '/sync/' + platform;
    const keys: string[] = [];
    let note = 'Az pişmiş';
    const externalId = 'RETRY';
    jest.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      const base = { ok: true, platform, remoteBranch: 'A1' };
      if (init?.method === 'POST') {
        keys.push(new Headers(init.headers).get('Idempotency-Key')!);
        if (keys.length === 1) throw new Error('Uncertain receipt');
        const body = JSON.parse(String(init.body));
        return Response.json({ ...base, externalId: body.externalId, action: body.action });
      }
      return Response.json({ ...base, orders: [{ total: 10000, externalId, paymentChannel: 'ONLINE', courier: 'PLATFORM',
        orderType: 'DELIVERY', items: [{ code: 'pide', quantity: 1, note }] }] });
    });
    await a.platform({ platform, remoteBranch: 'A1', key: 'mock', autoAccept: true, mappings: [{ code: 'pide', itemId: a.item }] });
    const getOrders = async (): Promise<{id:string; status:string; kitchenAt:string|null; externalId:string}[]> =>
      (await a.get()).body.orders.filter((row:{ externalId:string }) => row.externalId === externalId);
    const sync = () => a.t.post(a.root + route).send({});
    const replies = await Promise.all([sync(), sync()]);
    expect(replies.map(r => r.status).sort()).toEqual([201, 502]);
    expect(replies.find(r => r.status === 502)?.body.code).toBe('BRIDGE_APPROVAL_UNCERTAIN');
    expect(replies.find(r => r.status === 201)?.body).toEqual({ imported: 0, duplicates: 1 });
    const pending = await getOrders();
    expect(pending).toEqual([expect.objectContaining({ status: 'PENDING', kitchenAt: null })]);
    const id = pending[0].id;
    expect(a.drivers.kitchenJobs.has(id)).toBe(false);
    expect((await a.post(route, {})).body).toEqual({ imported: 0, duplicates: 1 });
    note = 'İçerik değişti';
    expect((await a.post(route, {}, 409)).body.code).toBe('BRIDGE_ORDER_CONFLICT');
    expect(keys).toHaveLength(1);
    await a.act(id, 'approve', { minutes: 15 });
    await a.act(id, 'approve', { minutes: 15 }, 409);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[1]).toEqual(keys[0]);
    expect(a.drivers.kitchenJobs.has(id)).toBe(true);
    expect(await getOrders()).toEqual([expect.objectContaining({ status: 'ACCEPTED' })]);
  });

  it('eşzamanlı başarılı ilk alma yalnız bir kez otomatik kabul yapar', async () => {
    const platform = 'MIGROS';
    const externalId = 'CONCURRENT';
    const requests: unknown[] = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      const base = { ok: true, platform, remoteBranch: 'A1' };
      if (init?.method === 'POST') {
        requests.push(JSON.parse(String(init.body)));
        return Response.json({ ...base, externalId, action: 'approve' });
      }
      return Response.json({ ...base, orders: [{ total: 10000, externalId, paymentChannel: 'ONLINE', courier: 'PLATFORM',
        orderType: 'DELIVERY', items: [{ code: 'pide', quantity: 1 }] }] });
    });
    await a.platform({ platform, remoteBranch:'A1', key:'mock', autoAccept:true, mappings:[{ code:'pide', itemId:a.item }] });
    const replies = await Promise.all([a.post('/sync/MIGROS', {}), a.post('/sync/MIGROS', {})]);
    expect(replies.map(r => r.body)).toEqual(expect.arrayContaining([{ imported:1, duplicates:0 }, { imported:0, duplicates:1 }]));
    expect(requests).toEqual([{ externalId, action:'approve', minutes:15 }]);
  });
});
