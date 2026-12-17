import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/db/prisma.service';
import { MarketplaceClock } from '../src/pos/delivery/marketplace-clock';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('Pazaryeri mutabakatı', () => {
  const env = process.env;
  const platform = 'GETIR', remoteBranch = 'A1';
  const row = (externalId: string, cancelled = false, total = 10000) => ({ externalId, total, cancelled });
  const order = (externalId: string, note = 'Az pişmiş') => ({
    externalId, total: 10000, paymentChannel: 'ONLINE', courier: 'PLATFORM',
    orderType: 'DELIVERY', items: [{ code: 'PIDE', quantity: 1, note }],
  });
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  let transport: jest.SpiedFunction<typeof fetch>;
  let batch: { orders: ReturnType<typeof order>[]; cancellations?: string[] };
  const route = (kit: DeliveryKit) => kit.panel + '/reconcile/' + platform;
  const compare = (rows: unknown[], status = 200, store = remoteBranch) =>
    a.api.post(route(a)).send({ remoteBranch: store, rows }).expect(status);
  const snapshot = () => app.get(PrismaService).run(a.owner, async tx => {
    const where = { branchId: a.branchId }, orderBy = { id: 'asc' as const };
    return {
      tickets: await tx.posTicket.findMany({ where, orderBy }),
      payments: await tx.posTicketPayment.findMany({ where: { accountId: a.accountId }, orderBy }),
      deliveries: await tx.posDelivery.findMany({ where, orderBy }),
      external: await tx.posExternalOrder.findMany({ where, orderBy }),
      stops: await tx.$queryRaw`SELECT * FROM pos_marketplace_cancellations WHERE branch_id=${a.branchId}::uuid ORDER BY external_id`,
      receipts: await tx.$queryRaw`SELECT * FROM pos_marketplace_receipts WHERE branch_id=${a.branchId}::uuid ORDER BY external_id`,
    };
  });

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'bridge', DELIVERY_BRIDGE_ORIGIN: 'https://example.invalid' };
    transport = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      const match = /^https:\/\/example\.invalid\/v1\/GETIR\/A1\/(health|orders|actions)$/.exec(String(url));
      if (!match) throw new Error('Yalnızca sentetik köprü kullanılabilir.');
      const base = { ok: true, platform, remoteBranch };
      if (match[1] === 'actions') {
        const { action, externalId } = JSON.parse(String(init?.body));
        return Response.json({ ...base, action, externalId });
      }
      return Response.json(match[1] === 'orders' ? { ...base, ...batch } : base);
    });
    app = await createTestApp();
    a = await deliveryKit(app, 'Mutabakat işletmesi');
    b = await deliveryKit(app, 'İkinci işletme');
    for (const kit of [a, b]) {
      await kit.platform({ platform, remoteBranch, key: 'mock-watch-secret', serverWatch: true,
        mappings: [{ code: 'PIDE', itemId: kit.item }] });
    }
    batch = { orders: ['OK', 'DIFF', 'MISSED', 'REJECTED', 'STOP', 'PAID'].map(id => order(id)) };
    await a.post('/sync/' + platform, {});
    const orders: { externalId: string; id: string }[] = (await a.get()).body.orders;
    const id = (key: string) => orders.find(o => o.externalId === key)!.id;
    await a.act(id('REJECTED'), 'reject', { reason: 'Ürün tükendi' });
    await a.act(id('PAID'), 'approve', { minutes: 15 });
    for (const action of ['prepared', 'handover']) await a.act(id('PAID'), action);
    await a.act(id('PAID'), 'deliver', {}, 409); // Test köprüsü mali belge kesmez.
    const run = () => app.get(MarketplaceClock).run(a.accountId, a.branchId, platform);
    batch = { orders: [], cancellations: ['STOP', 'EARLY'] };
    await run();
    batch = { orders: [order('WAIT'), order('CHANGED')] };
    await run();
    batch = { orders: [order('CHANGED', 'Çok pişmiş')] };
    await run();
    transport.mockClear();
  });

  afterAll(async () => {
    try {
      await app?.close();
      expect(transport).not.toHaveBeenCalled();
    } finally {
      transport?.mockRestore();
      process.env = env;
    }
  });

  it('eksik, farklı tutarlı, bekleyen ve çakışan kayıtları ayırır, tekrarında kayıtları değiştirmez', async () => {
    const before = await snapshot();
    const rows = [row('OK'), row('NONE'), row('DIFF', false, 10001), row('WAIT'), row('CHANGED')];
    const report = (await compare(rows)).body;
    expect(report.rows).toHaveLength(rows.length);
    expect(report.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...rows[0], localTotal: 10000, issues: [] }),
      expect.objectContaining({ ...rows[1], localTotal: null, issues: ['MISSING'] }),
      expect.objectContaining({ ...rows[2], localTotal: 10000, issues: ['TOTAL'] }),
      expect.objectContaining({ ...rows[3], issues: expect.arrayContaining(['WAITING']) }),
      expect.objectContaining({ ...rows[4], issues: expect.arrayContaining(['CONFLICT']) }),
    ]));
    expect((await compare(rows)).body.rows).toEqual(report.rows);
    expect(await snapshot()).toEqual(before);
  });

  it('iptal ve iade incelemesini bildirir, tahsilata veya sipariş durumuna dokunmaz', async () => {
    const before = await snapshot();
    const rows = [row('MISSED', true), row('REJECTED'), row('STOP', true), row('PAID', true), row('EARLY', true)];
    const report = (await compare(rows)).body;
    for (const [i, issue] of ['MISSED_CANCEL', 'LOCAL_CANCEL', 'CANCEL_PENDING', 'REVIEW_REFUND', 'STOP_ONLY'].entries()) {
      expect(report.rows).toContainEqual(expect.objectContaining({ ...rows[i], issues: expect.arrayContaining([issue]) }));
    }
    expect(await snapshot()).toEqual(before);
  });

  it('başka işletmenin şubesine erişilemez, aynı mağaza kodu ve kimlikler ayrı tutulur', async () => {
    const rows = [row('OK'), row('WAIT'), row('CHANGED')];
    await b.api.post(route(a)).send({ remoteBranch, rows }).expect(404);
    const report = (await b.api.post(route(b)).send({ remoteBranch, rows }).expect(200)).body;
    expect(report.rows).toHaveLength(rows.length);
    for (const record of rows) {
      expect(report.rows).toContainEqual(expect.objectContaining({ ...record, localTotal: null, issues: ['MISSING'] }));
    }
    await compare(rows, 409, 'A2');
  });

  it('1–500 benzersiz satır, tam kuruş ve açık iptal bilgisi gerektirir', async () => {
    const rows = Array.from({ length: 501 }, (_, i) => row('L-' + i));
    for (const invalid of [[], rows, [row('OK'), row('OK', true)], [row('')], [row(' OK')], [row('OK\n')], [row('OK', false, -1)],
      [row('OK', false, 10.5)], [{ externalId: 'OK', total: 10000 }]]) {
      await compare(invalid, 400);
    }
    expect((await compare(rows.slice(0, 500))).body.rows).toHaveLength(500);
    expect((await compare([row('OK')])).body.rows).toHaveLength(1);
  });
});
