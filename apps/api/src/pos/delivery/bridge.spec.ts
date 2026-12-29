import 'reflect-metadata';
import { sealConnectionSecret } from '../../pos-hub/secret';
import { assertSameOrder, MarketplaceBridge, marketplaces } from './bridge';
import { Connection, connectionId, DeliveryDrivers } from './drivers';
import { OrdersService } from './orders.service';
import type { ChannelResult } from './channel-trace';
import type { Tx } from '../../db/prisma.service';
import type { StaffCtx } from '../pos-auth.service';

const scope = { branchId: 'sube', accountId: 'hesap' };
const itemId = 'de91678e-c262-4fe0-8171-374f2496b9d5';
const order = {
  orderType: 'DELIVERY', externalId: 'S1', courier: 'PLATFORM', total: 12000, paymentChannel: 'ONLINE',
  items: [{ code: 'pide', quantity: 1 }, { code: 'ayran', quantity: 2, note: 'soğuk' }],
};
const config = (platform = 'GETIR'): Connection => ({
  platform, driver: 'bridge', remoteBranch: 'A1', autoAccept: false, enabled: true,
  minutes: 10, alertMinutes: 12, commissionBp: 0, secret: sealConnectionSecret(connectionId(scope, platform) + ':bridge', 'secret'),
  mappings: [{ code: 'pide', itemId }, { code: 'ayran', itemId: 'de91678e-c262-4fe0-8171-374f2496b9d6' }],
});
const response = (extra: object = {}) => Response.json({ ok: true, platform: 'GETIR', remoteBranch: 'A1', ...extra });

describe('Pazaryeri bağlantısı', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, POS_SECRET_KEY: 'x'.repeat(32),
      NODE_ENV: 'production', DELIVERY_PLATFORM_DRIVER: 'bridge', DELIVERY_BRIDGE_ORIGIN: 'https://partner.example' });
  });
  afterEach(() => jest.restoreAllMocks());

  it('istek kaydı nedeni kısa kodla taşır, platformun ham yanıtını ve anahtarı taşımaz', async () => {
    const drivers = new DeliveryDrivers();
    const log: [string, string, ChannelResult][] = [];
    drivers.record = (s, platform, r) => { log.push([s.branchId, platform, r]); };
    const timeout = Object.assign(new Error('süre'), { name: 'TimeoutError' });
    const mock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('gizli ayrıntı', { status: 503 })).mockRejectedValueOnce(timeout).mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('gizli', { headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(response({ orders: [{ ...order, items: [{ code: 'yok', quantity: 1 }] }] }))
      .mockResolvedValueOnce(response({ orders: 'bozuk' }));
    const driver = drivers.platform(scope, config());
    for (let n = 0; n < 6; n++) await expect(driver.pullBatch!()).rejects.toThrow();
    expect(log.map(([, , r]) => [r.kind, r.ok, r.code, r.message])).toEqual([
      ['ORDERS', false, 'HTTP_503', null], ['ORDERS', false, 'TIMEOUT', null], ['ORDERS', false, 'UNREACHABLE', null], ['ORDERS', false, 'INVALID_REPLY', null],
      ['ORDERS', false, 'REFUSED', 'Platform ürün kodunu katalogla eşleyin: yok'], ['ORDERS', false, 'INVALID_REPLY', null]]);
    // İptal gelen yanıtta bozuk sipariş iptali durdurmaz; kayıt da onu okumaz.
    mock.mockResolvedValueOnce(response({ cancellations: ['S9'], orders: 'bozuk' })).mockResolvedValueOnce(response({ orders: [order] }))
      .mockResolvedValueOnce(response({ externalId: 'S1', action: 'approve' }));
    expect((await driver.pullBatch!()).cancellations).toEqual(['S9']);
    await driver.pullBatch!();
    await driver.accept('S1', 10);
    expect(log.slice(6).map(([b, p, r]) => [b, p, r.kind, r.ok, r.orders])).toEqual([['sube', 'GETIR', 'CANCELLATIONS', true, ['S9']], ['sube', 'GETIR', 'ORDERS', true, ['S1']], ['sube', 'GETIR', 'ACCEPT', true, ['S1']]]);
    expect(JSON.stringify(log)).not.toMatch(/gizli|secret|soğuk/);
    expect(driver.reasons()).toContain('Ürün tükendi');
  });

  it.each(marketplaces)('%s yalnız kendi şubesiyle çalışır ve tüm kalemleri eşler', async platform => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValueOnce(response({ platform }))
      .mockResolvedValueOnce(response({ platform, orders: [order] }));
    const driver = new DeliveryDrivers().platform(scope, config(platform));
    expect(await driver.test()).toBe(true);
    const [remote] = await driver.pullOrders();
    expect(remote.order.items).toMatchObject([{ menuItemId: itemId }, { menuItemId: config().mappings[1].itemId, note: 'soğuk' }]);
    expect(remote.total).toBe(12000);
    expect(fetchMock).toHaveBeenLastCalledWith('https://partner.example/v1/' + platform + '/A1/orders', expect.objectContaining({
      method: 'GET', redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer secret' }),
    }));
    expect(() => new DeliveryDrivers().platform({ ...scope, branchId: 'other' }, config(platform))).toThrow();
    await expect(driver.pullOrders(remote.order)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('deneme bağlantısını ve güvenli olmayan adresi reddeder', () => {
    expect(() => new DeliveryDrivers().platform(scope, { ...config(), driver: undefined })).toThrow();
    expect(() => new MarketplaceBridge({ ...config(), remoteBranch: '..' }, 'key')).toThrow();
    process.env.DELIVERY_BRIDGE_ORIGIN = 'http://partner.example';
    expect(() => new MarketplaceBridge(config(), 'key')).toThrow();
  });

  it.each([
    { remoteBranch: 'A2', orders: [order] }, { platform: 'MIGROS', orders: [order] }, { ok: false, orders: [order] },
    { orders: [order, order] }, { orders: [{ ...order, total: 5.5 }] },
    { orders: [{ ...order, items: [{ code: 'pide', quantity: 0 }] }] },
    { orders: [{ ...order, items: [{ code: 'sahte', quantity: 1 }] }] },
    { orders: [{ ...order, items: [{ code: 'pide', quantity: 1, menuItemId: itemId }] }] },
    { orders: [{ ...order, customerId: 'not-a-uuid' }] },
    { orders: [{ ...order, paymentChannel: 'TEST' }] },
  ])('uyumsuz paket reddedilir %#', async reply => {
    const driver = new MarketplaceBridge(config(), 'key', async () => response(reply));
    await expect(driver.pullOrders()).rejects.toThrow();
  });

  it.each([
    { externalId:'S;1' },
    { externalId:'S"1' },
    { externalId:'S\u200b1' },
    { externalId:'S\u20281' },
    { externalId:'S\uFFFD1' },
    { total:2147483648 },
    { externalId:'S\u00001' },
    { externalId:'S\ud800' },
    { note:'Köfte\u0000' },
    { courier:'OWN' },
    { courier:'OWN', customerId:itemId },
    { addressId:itemId },
    { items:[{ code:'pide', quantity:1, options:[[]] }] },
    { items:[{ code:'pide', quantity:1, components:[[]] }] },
    { items:[{ code:'pide', quantity:1, components:[{ slotId:itemId, menuItemId:itemId, options:[[]] }] }] },
  ])('bozuk kimlik, teslimat veya iç içe seçim varsa tüm paketi reddeder %#', async bad => {
    const client = new MarketplaceBridge(config(), 'key', async () => response({orders:[order,{...order,externalId:'S2',...bad}]}));
    await expect(client.pullOrders()).rejects.toMatchObject({status:502});
  });

  it('iptal edilen siparişi eşlemeden atlar ve diğer siparişi tek GET ile döndürür', async () => {
    const obsolete = { ...order, items: [{ code: 'silinen', quantity: 1 }] };
    const transport = jest.fn(async () => response({
      orders: [obsolete, { ...order, externalId: 'S2' }], cancellations: ['S1', 'S3'],
    }));
    const client = new MarketplaceBridge(config(), 'key', transport);
    const batch = await client.pullBatch();
    expect(batch.cancellations).toEqual(['S1', 'S3']);
    expect(batch.orders.map(o => o.externalId)).toEqual(['S2']);
    expect(batch.orders).toBe(batch.orders);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith('https://partner.example/v1/GETIR/A1/orders', expect.objectContaining({ method: 'GET' }));
  });

  it('eski kayıttaki mutabakata uygun olmayan kimliğin iptalini yine de işler', async () => {
    const legacy = { ...order, externalId: 'S;1' };
    const client = new MarketplaceBridge(config(), 'key', async () => response({
      orders: [legacy, order], cancellations: [legacy.externalId],
    }));
    const batch = await client.pullBatch();
    expect(batch.cancellations).toEqual(['S;1']);
    expect(batch.orders.map(o => o.externalId)).toEqual(['S1']);
  });

  it('iptal alanı olmayan yanıtı destekler, eski çağrıda iptal kaybına izin vermez', async () => {
    const legacy = new MarketplaceBridge(config(), 'key', async () => response({ orders: [] }));
    await expect(legacy.pullBatch()).resolves.toEqual({ orders: [], cancellations: [] });
    const cancellations = Array.from({ length: 20 }, (_, i) => String(i).padStart(100, 'A'));
    const client = new MarketplaceBridge(config(), 'key', async () => response({ orders: [], cancellations }));
    await expect(client.pullBatch()).resolves.toEqual({ orders: [], cancellations });
    await expect(client.pullOrders()).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    null, 1, 'S1', ['S1', 'S1'], [1], [{}], [''], [' S1'], ['S1 '], ['S\n1'], ['S\u007f1'],
    ['S\u00851'], ['A'.repeat(101)], Array.from({ length: 21 }, (_, i) => String(i)),
  ].map(cancellations => ({ cancellations })))('geçersiz iptal listesinde tüm paketi reddeder %#', async ({ cancellations }) => {
    const client = new MarketplaceBridge(config(), 'key', async () => response({ orders: [order], cancellations }));
    await expect(client.pullBatch()).rejects.toMatchObject({ status: 502 });
  });

  it('platformun seçenek kodunu üründe ve menü bileşeninde bizim seçeneğe çevirir; bilinmeyen kod adıyla reddedilir', async () => {
    const line = (options: object[]) => ({ orders: [{ ...order, items: [{ code: 'pide', quantity: 1, options, components: [{ slotId: itemId, menuItemId: itemId, options }] }] }] });
    const pull = (options: object[]) => new MarketplaceBridge({ ...config(), optionMappings: [{ code: 'ACI', optionId: itemId }] }, 'key', async () => response(line(options))).pullOrders();
    const [{ order: got }] = await pull([{ code: 'ACI', quantity: 1 }]);
    expect(got.items[0].options).toEqual([{ optionId: itemId, quantity: 1 }]);
    expect(got.items[0].components?.[0].options).toEqual([{ optionId: itemId, quantity: 1 }]);
    await expect(pull([{ code: 'SOS', quantity: 1 }])).rejects.toMatchObject({ status: 409, message: 'Platform seçenek kodunu katalogla eşleyin: SOS' });
    for (const bad of [{ code: 'ACI', optionId: itemId }, { code: 5 }, { code: 'ACI', price: 1 }]) await expect(pull([bad])).rejects.toMatchObject({ status: 502 });
  });

  it('iptal önceliği yinelenen veya bozuk sipariş kimliklerini gizlemez', async () => {
    for (const orders of [[order, order], [{ ...order, externalId: 'S\t1' }]]) {
      const client = new MarketplaceBridge(config(), 'key', async () => response({ orders, cancellations: ['S1'] }));
      const batch = await client.pullBatch();
      expect(batch.cancellations).toEqual(['S1']);
      expect(() => batch.orders).toThrow('Platform yanıtı doğrulanamadı');
    }
  });

  it('farklı siparişteki hata doğrulanmış iptale erişimi engellemez', async () => {
    const client = new MarketplaceBridge(config(), 'key', async () => response({
      orders: [{ ...order, items: [{ code: 'silinen', quantity: 1 }] }], cancellations: ['S2'],
    }));
    const batch = await client.pullBatch();
    expect(batch.cancellations).toEqual(['S2']);
    expect(() => batch.orders).toThrow('Platform ürün kodunu katalogla eşleyin');
    await expect(client.pullOrders()).rejects.toThrow('Platform iptalleri');
  });

  it('kapalı bağlantıda iptal sorgusu da yapmaz', async () => {
    const transport = jest.fn();
    const client = new MarketplaceBridge({ ...config(), enabled: false }, 'key', transport);
    await expect(client.pullBatch()).rejects.toMatchObject({ status: 409 });
    expect(transport).not.toHaveBeenCalled();
  });

  it('bozuk UTF-8 kimlikleri aynı karaktere dönüştürüp içe almaz', async () => {
    const bytes = Buffer.from(JSON.stringify({ok:true,platform:'GETIR',remoteBranch:'A1',orders:[order]}));
    bytes[bytes.indexOf('S1')] = 0xff;
    const client = new MarketplaceBridge(config(), 'key', async () =>
      new Response(new Uint8Array(bytes), {headers:{'Content-Type':'application/json'}}));
    await expect(client.pullOrders()).rejects.toMatchObject({status:502});
  });

  it('gel-al, adresli teslimat, Türkçe not ve bileşen seçeneklerini korur', async () => {
    const options = [{optionId:itemId, quantity:1}];
    const components = [{slotId:itemId,menuItemId:itemId,options}];
    const signed = {...order,courier:'OWN',customerId:itemId,addressId:itemId,
      items:[{code:'pide',quantity:1,note:'Soğansız 🫓',components,options}]};
    const client = new MarketplaceBridge(config(), 'key', async () => response({
      orders:[signed,{...order,orderType:'TAKEAWAY',courier:'OWN',externalId:'S2'}],
    }));
    const [delivery,pickup] = await client.pullOrders();
    expect(delivery.order.items).toMatchObject([{menuItemId:itemId,note:'Soğansız 🫓',components,options}]);
    expect(pickup.order.orderType).toBe('TAKEAWAY');
  });

  it('JSON alan sırası değişirse tekrardır, mağaza veya sepet değişirse çakışmadır', async () => {
    const reversed = Object.fromEntries(Object.entries(order).reverse());
    const replies = [order, reversed, { ...order, paymentChannel: 'CASH' }];
    const client = new MarketplaceBridge(config(), 'key', async () => response({ orders: [replies.shift()] }));
    const [first] = await client.pullOrders();
    const [retry] = await client.pullOrders();
    const [changed] = await client.pullOrders();
    expect(first.raw).toEqual({ source: 'bridge-v1', remoteBranch: 'A1', total: 12000, fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(() => assertSameOrder(first.raw, retry.raw)).not.toThrow();
    expect(() => assertSameOrder(first.raw, changed.raw)).toThrow('farklı mağaza veya içerikle');
    expect(() => assertSameOrder(first.raw, { ...retry.raw, remoteBranch: 'A2' })).toThrow('farklı mağaza veya içerikle');
    expect(() => assertSameOrder({ source: 'bridge-v1', remoteBranch: 'A1', total: 500 }, retry.raw)).toThrow();
  });

  it('aynı eylem aynı anahtarı taşır, onay başka sipariş için geçerli olmaz', async () => {
    const fn = jest.spyOn(global, 'fetch').mockResolvedValueOnce(response({ externalId: 'other', action: 'approve' }))
      .mockResolvedValueOnce(response({ externalId: 'S1', action: 'approve' }))
      .mockResolvedValueOnce(response({ externalId: 'S1', action: 'prepared' }));
    const driver = new MarketplaceBridge(config(), 'key');
    await expect(driver.accept('S1', 10)).rejects.toThrow('onayı');
    await driver.accept('S1', 10);
    await driver.updateStatus('S1', 'prepared');
    const keys = fn.mock.calls.map(([, options]) => new Headers(options?.headers).get('Idempotency-Key'));
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[1]).toEqual(keys[0]);
    expect(keys[2]).not.toEqual(keys[0]);
  });

  it('taşıma hatası sır döndürmez veya otomatik tekrar yapmaz', async () => {
    const fail = jest.fn().mockRejectedValue(new Error('secret'));
    await expect(new MarketplaceBridge(config(), 'key', fail).reject('S1', 'Diğer')).rejects.toThrow(/^Platform onayı/);
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it('şube ve kanal bazında tekrarı atlar, tutar uyuşmazlığında siparişi onaylamaz', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => response({ orders: [order] }));
    const settings = { branch: { minimum: 0 }, platforms: { GETIR: { ...config(), autoAccept: true } } };
    const known = jest.fn().mockResolvedValueOnce([{ externalId: 'S1', raw: {source:'bridge-v1',remoteBranch:'A1',total:12000} }]).mockResolvedValueOnce([]);
    const tx = { $executeRaw: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([]), posDeliverySettings: { findFirst: async () => ({ settings }) },
      accountModule: { findMany: async () => ['SALES', 'POS', 'CHANNELS'].map(module => ({ module, enabled: true })) },
    account: { findUnique: async () => ({ status: 'ACTIVE', trialEndsAt: null }) }, subscription: { findUnique: async () => null },
      posExternalOrder: { findMany: known, findFirst: jest.fn() }, posDelivery: { findFirst: jest.fn() } } as unknown as Tx;
    const tickets = { orderLines: jest.fn().mockResolvedValue({ total: 11999 }) };
    const service = new OrdersService(null!, tickets as never, null!, new DeliveryDrivers());
    const ctx = scope as StaffCtx;
    expect(await service.sync(tx, ctx, 'GETIR')).toEqual({ imported: 0, duplicates: 1 });
    expect(tickets.orderLines).not.toHaveBeenCalled();
    await expect(service.sync(tx, ctx, 'GETIR')).rejects.toThrow('toplamı');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
