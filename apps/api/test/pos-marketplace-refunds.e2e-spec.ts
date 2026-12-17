import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/db/prisma.service';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('Pazaryeri iadesinin yerel siparişle karşılaştırılması', () => {
  const env = process.env;
  const platform = 'GETIR', remoteBranch = 'A1', externalId = 'SAMPLE-REFUND-1';
  const base = { ok: true, platform, remoteBranch };
  const order = {
    externalId, total: 10000, paymentChannel: 'ONLINE', courier: 'PLATFORM',
    orderType: 'DELIVERY', items: [{ code: 'PIDE', quantity: 1 }],
  };
  const refunds = [
    { reference: 'R-1', amount: 2501, state: 'SUCCEEDED' },
    { reference: 'R-2', amount: 499, state: 'SUCCEEDED' },
    { reference: 'R-3', amount: 7000, state: 'PENDING' },
    { reference: 'R-4', amount: 9000, state: 'FAILED' },
  ];
  const batch = { ...base, externalId, complete: true, count: refunds.length, refunds };
  let response = batch;
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  let transport: jest.SpiedFunction<typeof fetch>;
  const route = (kit: DeliveryKit) => kit.panel + '/refunds/' + platform;
  const check = (kit: DeliveryKit, status = 200, id = externalId, store = remoteBranch) =>
    kit.api.post(route(kit)).send({ remoteBranch: store, externalId: id }).expect(status);
  const snapshot = (kit: DeliveryKit) => app.get(PrismaService).run(kit.owner, async tx => {
    const where = { branchId: kit.branchId }, orderBy = { id: 'asc' as const };
    return {
      tickets: await tx.posTicket.findMany({ where, orderBy }),
      payments: await tx.posTicketPayment.findMany({ where: { accountId: kit.accountId }, orderBy }),
      refunds: await tx.posRefund.findMany({ where, orderBy }),
      sales: await tx.sale.findMany({ where, orderBy }),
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
      if (pathname === '/v1/GETIR/A1/orders') return Response.json({ ...base, orders: [order] });
      if (pathname !== '/v1/GETIR/A1/refunds' || searchParams.get('externalId') !== externalId) {
        throw new Error('Beklenmeyen köprü sorgusu.');
      }
      return Response.json(response);
    });
    app = await createTestApp();
    a = await deliveryKit(app, 'İade karşılaştırma işletmesi');
    b = await deliveryKit(app, 'Diğer işletme');
    for (const kit of [a, b]) {
      await kit.platform({ platform, remoteBranch, key: 'mock-refund-secret', mappings: [{ code: 'PIDE', itemId: kit.item }] });
    }
    expect((await a.post('/sync/' + platform, {})).body.imported).toBe(1);
  });

  beforeEach(() => {
    transport.mockClear();
    response = batch;
  });

  afterAll(async () => {
    try { await app?.close(); }
    finally {
      transport?.mockRestore();
      process.env = env;
    }
  });

  it('başarılı ve bekleyen iadeyi ayırır, başarısız denemeyi saymaz, ikinci okumada da para hareketi yaratmaz', async () => {
    const before = await snapshot(a);
    const { body } = await check(a);
    expect(body).toMatchObject({
      platform, remoteBranch, externalId, localTotal: 10000, localRefund: 0,
      succeeded: 3000, pending: 7000, difference: 3000, refunds: expect.arrayContaining(refunds),
      fiscalVerified: false, bankVerified: false,
    });
    expect(body.refunds).toHaveLength(refunds.length);
    expect(JSON.stringify(body)).not.toContain('mock-refund-secret');
    expect((await check(a)).body).toEqual(body);
    expect(transport).toHaveBeenCalledTimes(2);
    for (const [url, init] of transport.mock.calls) {
      expect(init?.method).toBe('GET');
      const parsed = new URL(String(url));
      expect(parsed.pathname).toBe('/v1/GETIR/A1/refunds');
      expect([...parsed.searchParams.entries()]).toEqual([['externalId', externalId]]);
    }
    expect(await snapshot(a)).toEqual(before);
  });

  it('başarılı ve bekleyen toplamı siparişi bir kuruş aşınca karşılaştırmayı durdurur', async () => {
    const before = await snapshot(a);
    response = { ...batch, refunds: refunds.map(r => r.state === 'PENDING' ? { ...r, amount: 7001 } : r) };
    await check(a, 409);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(await snapshot(a)).toEqual(before);
  });

  it('eksik iade dökümünden sonuç çıkarmaz, boş fakat tam kaydı sıfır olarak okur', async () => {
    const before = await snapshot(a);
    response = { ...batch, complete: false };
    await check(a, 502);
    response = { ...batch, refunds: [], count: 0 };
    expect((await check(a)).body).toMatchObject({
      succeeded: 0, pending: 0, difference: 0, refunds: [], fiscalVerified: false, bankVerified: false,
    });
    expect(await snapshot(a)).toEqual(before);
  });

  it('yerel sipariş yoksa, mağaza değiştiyse veya işletme farklıysa köprüye gitmez', async () => {
    const before = await snapshot(b);
    await check(a, 409, 'UNKNOWN');
    await check(a, 409, externalId, 'A2');
    await b.api.post(route(a)).send({ remoteBranch, externalId }).expect(404);
    await check(b, 409);
    expect(transport).not.toHaveBeenCalled();
    expect(await snapshot(b)).toEqual(before);
  });
});
