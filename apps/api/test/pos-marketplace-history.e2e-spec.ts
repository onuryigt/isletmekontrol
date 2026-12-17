import type { INestApplication } from '@nestjs/common';
import { addDays, localClock } from '../src/common/clock';
import { PrismaService } from '../src/db/prisma.service';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('Pazaryeri geçmişinin şube günüyle karşılaştırılması', () => {
  const env = process.env;
  const platform = 'GETIR', remoteBranch = 'A1', timezone = 'Europe/Istanbul';
  const base = { ok: true, platform, remoteBranch };
  const orders = ['MATCH', 'LOCAL'].map(externalId => ({
    externalId, total: 10000, paymentChannel: 'ONLINE', courier: 'PLATFORM',
    orderType: 'DELIVERY', items: [{ code: 'PIDE', quantity: 1 }],
  }));
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  let transport: jest.SpiedFunction<typeof fetch>;
  let day: string, incomplete = false;
  const route = (kit: DeliveryKit) => kit.panel + '/history/' + platform;
  const history = (kit: DeliveryKit, date = day, status = 200, store = remoteBranch) =>
    kit.api.post(route(kit)).send({ remoteBranch: store, day: date }).expect(status);
  const snapshot = (kit: DeliveryKit) => app.get(PrismaService).run(kit.owner, async tx => {
    const where = { branchId: kit.branchId }, orderBy = { id: 'asc' as const };
    return {
      tickets: await tx.posTicket.findMany({ where, orderBy }),
      payments: await tx.posTicketPayment.findMany({ where: { accountId: kit.accountId }, orderBy }),
      deliveries: await tx.posDelivery.findMany({ where, orderBy }),
      external: await tx.posExternalOrder.findMany({ where, orderBy }),
      stops: await tx.$queryRaw`SELECT * FROM pos_marketplace_cancellations WHERE branch_id=${kit.branchId}::uuid ORDER BY external_id`,
      receipts: await tx.$queryRaw`SELECT * FROM pos_marketplace_receipts WHERE branch_id=${kit.branchId}::uuid ORDER BY external_id`,
    };
  });

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'bridge', DELIVERY_BRIDGE_ORIGIN: 'https://example.invalid' };
    transport = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      const { origin, pathname, searchParams } = new URL(String(url));
      if (init?.method !== 'GET' || origin !== 'https://example.invalid') throw new Error('Yalnızca sentetik köprü okunabilir.');
      if (pathname === '/v1/GETIR/A1/health') return Response.json(base);
      if (pathname === '/v1/GETIR/A1/orders') return Response.json({ ...base, orders });
      if (pathname !== '/v1/GETIR/A1/history') throw new Error('Beklenmeyen köprü adresi.');
      const from = searchParams.get('from')!, until = searchParams.get('until')!;
      const page = Number(searchParams.get('page'));
      const row = {
        externalId: page === 1 ? 'MATCH' : 'REMOTE', total: 10000, cancelled: false,
        createdAt: page === 1 ? from : new Date(Date.parse(until) - 1).toISOString(),
      };
      return Response.json({
        ...base, from, until, page, pages: 2, count: 2, snapshot: 'sample-1',
        rows: incomplete && page === 2 ? [] : [row],
      });
    });
    app = await createTestApp();
    a = await deliveryKit(app, 'Geçmiş kontrolü');
    b = await deliveryKit(app, 'Diğer işletme');
    for (const kit of [a, b]) {
      await kit.platform({ platform, remoteBranch, key: 'mock-history-secret', mappings: [{ code: 'PIDE', itemId: kit.item }] });
    }
    expect((await a.post('/sync/' + platform, {})).body.imported).toBe(2);
    const imported = (await snapshot(a)).external.find(o => o.externalId === 'LOCAL')!;
    day = localClock(imported.createdAt, timezone).day;
  });

  beforeEach(() => {
    transport.mockClear();
    incomplete = false;
  });

  afterAll(async () => {
    try { await app?.close(); }
    finally {
      transport?.mockRestore();
      process.env = env;
    }
  });

  it('İstanbul gece yarısından sonraki gece yarısına iki sayfayı okur, iki yöndeki farkları yazmadan gösterir', async () => {
    const before = await snapshot(a);
    const { body } = await history(a);
    const from = new Date(day + 'T00:00:00+03:00').toISOString();
    const until = new Date(addDays(day, 1) + 'T00:00:00+03:00').toISOString();
    expect(transport.mock.calls.map(([url, init]) => {
      const { pathname, searchParams } = new URL(String(url));
      return { method: init?.method, pathname, from: searchParams.get('from'), until: searchParams.get('until'), page: searchParams.get('page') };
    })).toEqual(['1', '2'].map(page => ({ method: 'GET', pathname: '/v1/GETIR/A1/history', from, until, page })));
    expect(body).toMatchObject({ day, timezone, platform, remoteBranch, count: 2, localOnly: ['LOCAL'] });
    expect(body.rows).toEqual([
      { externalId: 'MATCH', cancelled: false, total: 10000, localTotal: 10000, issues: [] },
      { externalId: 'REMOTE', cancelled: false, total: 10000, localTotal: null, issues: ['MISSING'] },
    ]);
    expect(JSON.stringify(body)).not.toContain('mock-history-secret');
    expect(await snapshot(a)).toEqual(before);
    expect((await history(a, addDays(day, -1))).body.localOnly).toEqual([]);
  });

  it('son sayfa eksikse kısmi rapor yayımlamaz ve yerel kayıtları değiştirmez', async () => {
    incomplete = true;
    const before = await snapshot(a);
    const { body } = await history(a, day, 502);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(body.rows).toBeUndefined();
    expect(body.localOnly).toBeUndefined();
    expect(await snapshot(a)).toEqual(before);
  });

  it('başka işletmeye erişemez, aynı mağaza kodlu ikinci hesapta yerel sipariş görünmez', async () => {
    await b.api.post(route(a)).send({ remoteBranch, day }).expect(404);
    expect(transport).not.toHaveBeenCalled();
    const before = await snapshot(b);
    const { body } = await history(b);
    expect(body.localOnly).toEqual([]);
    expect(body.rows).toHaveLength(2);
    for (const row of body.rows) expect(row).toMatchObject({ localTotal: null, issues: ['MISSING'] });
    expect(await snapshot(b)).toEqual(before);
  });

  it('mağaza veya takvim günü geçersizse köprü çağrısı yapmaz', async () => {
    await history(a, day, 409, 'A2');
    for (const date of ['2025-02-29', '2026-04-31', '2026-1-2', day + 'T00:00:00Z']) {
      await history(a, date, 400);
    }
    expect(transport).not.toHaveBeenCalled();
  });
});
