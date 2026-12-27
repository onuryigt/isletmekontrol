import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/db/prisma.service';
import * as receipts from '../src/pos/delivery/marketplace-receipts';
import { MarketplaceClock } from '../src/pos/delivery/marketplace-clock';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('Kasa kapalıyken pazaryeri takibi', () => {
  const env = process.env;
  const order = (externalId: string, note = 'Az pişmiş') => ({
    externalId, total: 10000, paymentChannel: 'ONLINE', courier: 'PLATFORM',
    orderType: 'DELIVERY', items: [{ code: 'PIDE', quantity: 1, note }],
  });
  const reads: string[] = [];
  let batch: { orders: ReturnType<typeof order>[]; cancellations?: string[] };
  let pauseRead: (() => Promise<void>) | undefined;
  let app: INestApplication;
  let clock: MarketplaceClock;
  let a: DeliveryKit;
  let transport: jest.SpiedFunction<typeof fetch>;

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'bridge', DELIVERY_BRIDGE_ORIGIN: 'https://example.invalid' };
    transport = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      const match = /^https:\/\/example\.invalid\/v1\/([A-Z]+)\/A1\/(health|orders)$/.exec(String(url));
      if (!match || init?.method !== 'GET') throw new Error('Yalnızca sentetik köprü okunabilir.');
      const [, platform, endpoint] = match;
      const base = { ok: true, remoteBranch: 'A1', platform };
      if (endpoint === 'health') return Response.json(base);
      reads.push(platform);
      await pauseRead?.();
      return Response.json({ ...base, ...batch });
    });
    app = await createTestApp();
    clock = app.get(MarketplaceClock);
    a = await deliveryKit(app, 'Sunucu izleme denemesi');
  });

  afterAll(async () => {
    try {
      await app?.close();
      expect(transport.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
    } finally {
      transport?.mockRestore();
      process.env = env;
    }
  });

  const connect = (platform: string, serverWatch?: boolean) => a.platform({
    platform, serverWatch, remoteBranch: 'A1', key: 'mock-watch-secret', mappings: [{ code: 'PIDE', itemId: a.item }],
  });
  const run = (platform: string) => clock.run(a.accountId, a.branchId, platform);
  const sync = (platform: string, status = 201) => a.post('/sync/' + platform, {}, status);
  const status = async (platform: string) => {
    const panel = (await a.api.get(a.panel).expect(200)).body;
    return panel.platforms.find((p: { platform: string }) => p.platform === platform).serverStatus;
  };
  const counts = (channel: string) => app.get(PrismaService).run(a.owner, async tx => {
    const where = { branchId: a.branchId, channel };
    return [await tx.posTicket.count({ where }), await tx.posDelivery.count({ where })];
  });

  it('yalnız açılan kanalı izler, siparişi kasa almadan adisyon oluşturmaz, aynı siparişi bir kez işler', async () => {
    await connect('MIGROS');
    await connect('GETIR', true);
    batch = { orders: [order('SERVER-1')] };
    await clock.tick();
    expect(reads).toEqual(['GETIR']);
    await run('GETIR');
    expect(await status('GETIR')).toMatchObject({ lastOk: expect.any(String), failed: false, waiting: 1, conflicts: 0 });
    expect(await counts('GETIR')).toEqual([0, 0]);
    batch = { orders: [] };
    expect((await sync('GETIR')).body.imported).toBe(0);
    expect(await counts('GETIR')).toEqual([0, 0]);
    expect(await status('GETIR')).toMatchObject({ waiting: 1 });
    batch = { orders: [order('SERVER-1')] };
    expect((await sync('GETIR')).body.imported).toBe(1);
    expect(await status('GETIR')).toMatchObject({ waiting: 0, conflicts: 0 });
    expect((await sync('GETIR')).body.imported).toBe(0);
    expect(await counts('GETIR')).toEqual([1, 1]);
  });

  it('kasaya ulaşmadan iptal edilen siparişi kuyruktan çıkarır, tekrar gelirse de açmaz', async () => {
    const platform = 'TRENDYOL', externalId = 'SERVER-2';
    await connect(platform, true);
    batch = { orders: [order(externalId)] };
    await run(platform);
    expect(await status(platform)).toMatchObject({ waiting: 1 });
    batch = { orders: [], cancellations: [externalId] };
    await run(platform);
    expect(await status(platform)).toMatchObject({ waiting: 0 });
    batch = { orders: [order(externalId)] };
    expect((await sync(platform)).body.imported).toBe(0);
    expect(await counts(platform)).toEqual([0, 0]);
  });

  it('kasaya ulaşmış siparişin iptalini kasadan yeni sorgu gelmeden panoya yansıtır', async () => {
    const platform = 'MIGROS', externalId = 'SERVER-3';
    await connect(platform, true);
    batch = { orders: [order(externalId)] };
    await run(platform);
    expect((await sync(platform)).body.imported).toBe(1);
    batch = { orders: [], cancellations: [externalId] };
    await run(platform);
    await run(platform);
    expect((await a.get()).body.orders).toContainEqual(expect.objectContaining({
      channel: platform, externalId, remoteCancelled: true, nextActions: ['reject'],
    }));
    expect(await counts(platform)).toEqual([1, 1]);
  });

  it('aynı siparişin farklı içeriğini sessizce değiştirmez, kasaya çakışma bildirir', async () => {
    const platform = 'YEMEKSEPETI', externalId = 'SERVER-4';
    await connect(platform, true);
    batch = { orders: [order(externalId)] };
    await run(platform);
    batch = { orders: [order(externalId, 'Çok pişmiş')] };
    await run(platform);
    expect(await status(platform)).toMatchObject({ conflicts: 1 });
    await sync(platform, 409);
    expect(await counts(platform)).toEqual([0, 0]);
    batch = { orders: [order(externalId)] };
    expect((await sync(platform)).body.imported).toBe(1);
    expect(await status(platform)).toMatchObject({ waiting: 0, conflicts: 0 });
  });

  it('aynı kanalı eşzamanlı iki işçi okumaz, izleme kapatılırsa yoldaki yanıtı işlemez', async () => {
    const platform = 'TRENDYOL';
    await connect(platform, true);
    batch = { orders: [order('STALE-5')] };
    const start = reads.length;
    let release!: () => void, notify!: () => void;
    const paused = new Promise<void>(resolve => { notify = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    pauseRead = async () => { pauseRead = undefined; notify(); await resume; };
    const first = run(platform);
    try {
      await Promise.race([paused, first.then(() => { throw new Error('İlk işçi köprüye ulaşamadı.'); })]);
      await run(platform);
      expect(reads.slice(start)).toEqual([platform]);
      await connect(platform, false);
    } finally {
      release();
      pauseRead = undefined;
      await first;
    }
    expect(await status(platform)).toMatchObject({ waiting: 0, conflicts: 0 });
    expect(await counts(platform)).toEqual([0, 0]);
    await run(platform);
    expect(reads.slice(start)).toEqual([platform]);
  });

  it('kesintide son başarılı kontrolü ve bekleyen kaydı korur, iyileşince tek sipariş açar', async () => {
    const platform = 'GETIR';
    await connect(platform, true);
    batch = { orders: [order('RECOVERY-6')] };
    await run(platform);
    const before = await status(platform);
    expect(before).toMatchObject({ failed: false, waiting: 1, samples: [
      { externalId: 'RECOVERY-6', conflict: false, receivedAt: expect.any(String) }
    ] });
    transport.mockRejectedValueOnce(new Error('mock-watch-secret'));
    await run(platform);
    const failed = await status(platform);
    expect(failed).toMatchObject({ lastOk: before.lastOk, failed: true, waiting: 1 });
    expect(JSON.stringify(failed)).not.toMatch(/mock-watch-secret|Az pişmiş|fingerprint/);
    await run(platform);
    expect(await status(platform)).toMatchObject({ failed: false, waiting: 1 });
    expect((await sync(platform)).body.imported).toBe(1);
    expect((await sync(platform)).body.imported).toBe(0);
    expect(await status(platform)).toMatchObject({ waiting: 0 });
  });

  it('gelen siparişi biz kaydedemezsek istek kaydında ayrı neden görünür, düzelince sayım bozulmaz', async () => {
    const platform = 'MIGROS';
    await connect(platform, true);
    batch = { orders: [order('SAVE-7')] };
    const broken = jest.spyOn(receipts, 'recordReceipts').mockRejectedValueOnce(new Error('veritabanı ayrıntısı'));
    await run(platform);
    broken.mockRestore();
    expect(await status(platform)).toMatchObject({ failed: true });
    await app.get(PrismaService).settleBackground();
    const log = async () => (await a.api.get('/pos/delivery-platforms/requests?platform=MIGROS&kind=ORDERS').expect(200)).body.items;
    expect((await log()).slice(0, 2)).toMatchObject([
      { ok: false, code: 'NOT_SAVED', reason: 'Gelen sipariş kaydedilemedi.' }, { ok: true, orders: ['SAVE-7'] }]);
    await run(platform);
    await app.get(PrismaService).settleBackground();
    expect((await log())[0]).toMatchObject({ ok: true, orders: ['SAVE-7'] });
    expect(JSON.stringify(await log())).not.toMatch(/veritabanı ayrıntısı|mock-watch-secret|Az pişmiş/);
  });

  it('başka hesabın iş anahtarıyla okuma yapmaz ve kayıtları göstermeden yalıtır', async () => {
    const other = await deliveryKit(app, 'Başka örnek işletme');
    const start = reads.length;
    await clock.run(other.accountId, a.branchId, 'GETIR');
    expect(reads).toHaveLength(start);
    const rows = await app.get(PrismaService).run(other.owner, tx => tx.$queryRaw`
      SELECT platform FROM pos_marketplace_runs WHERE account_id=${a.accountId}::uuid`);
    expect(rows).toEqual([]);
  });
});
