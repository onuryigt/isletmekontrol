import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/db/prisma.service';
import { createTestApp } from './helpers';
import { deliveryKit, type DeliveryKit } from './pos-delivery-kit';

jest.setTimeout(120_000);

describe('Pazaryeri hakediş karşılaştırması', () => {
  const env = process.env;
  const platform = 'GETIR', remoteBranch = 'A1';
  const row = (externalId: string, changes: object = {}) => ({
    externalId, gross: 10000, refund: 0, commission: 500, deductions: 125, net: 9375, ...changes,
  });
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  const route = (kit: DeliveryKit) => kit.panel + '/settlement/' + platform;
  const compare = (rows: unknown[], status = 200, store = remoteBranch) =>
    a.api.post(route(a)).send({ remoteBranch: store, rows }).expect(status);
  const snapshot = () => app.get(PrismaService).run(a.owner, async tx => {
    const where = { branchId: a.branchId }, orderBy = { id: 'asc' as const };
    return {
      tickets: await tx.posTicket.findMany({ where, orderBy }),
      payments: await tx.posTicketPayment.findMany({ where: { accountId: a.accountId }, orderBy }),
      refunds: await tx.posRefund.findMany({ where, orderBy }),
      sales: await tx.sale.findMany({ where, orderBy }),
      deliveries: await tx.posDelivery.findMany({ where, orderBy }),
      external: await tx.posExternalOrder.findMany({ where, orderBy }),
      actions: [...a.drivers.actions],
    };
  });

  beforeAll(async () => {
    process.env = { ...env, DELIVERY_PLATFORM_DRIVER: 'fake' };
    app = await createTestApp();
    a = await deliveryKit(app, 'Örnek hakediş işletmesi');
    b = await deliveryKit(app, 'İkinci hakediş işletmesi');
    for (const kit of [a, b]) await kit.platform({ platform, remoteBranch, commissionBp: 500 });
    const pull = async (externalId: string, paymentChannel = 'ONLINE') => {
      const dto = a.order({ platform, externalId, paymentChannel, courier: 'PLATFORM', orderType: 'DELIVERY' });
      return (await a.post('/pull', dto)).body.id as string;
    };
    const complete = async (externalId: string, paymentChannel = 'ONLINE') => {
      const id = await pull(externalId, paymentChannel);
      await a.act(id, 'approve', { minutes: 15 });
      for (const action of ['prepared', 'handover', 'deliver']) await a.act(id, action);
    };
    await complete('OLD');
    await complete('CASH', 'CASH');
    await pull('OPEN');
    await a.act(await pull('STOP'), 'reject', { reason: 'Ürün tükendi' });
    await a.platform({ platform, remoteBranch, commissionBp: 750 });
    await complete('NEW');
  });

  afterAll(async () => {
    try { await app?.close(); }
    finally { process.env = env; }
  });

  it('komisyon değişikliğini geçmiş siparişlere taşımaz, kesintileri kuruş olarak hesaplar', async () => {
    const old = row('OLD'), current = row('NEW', { commission: 750, net: 9125 });
    const { body } = await compare([old, current]);
    expect(body.rows).toEqual([
      { ...old, localGross: 10000, localRefund: 0, estimatedCommission: 500, calculatedNet: 9375, issues: [] },
      { ...current, localGross: 10000, localRefund: 0, estimatedCommission: 750, calculatedNet: 9125, issues: [] },
    ]);
  });

  it('brüt, iade, komisyon ve net farklarını ayrı bildirir, negatif neti kabul eder ve fişi değiştirmez', async () => {
    const before = await snapshot();
    const diff = row('OLD', { gross: 10001, refund: 10000, commission: 501, deductions: 125, net: -624 });
    const { body } = await compare([diff]);
    expect(body.rows).toEqual([{
      ...diff, localGross: 10000, localRefund: 0, estimatedCommission: 500, calculatedNet: -625,
      issues: expect.arrayContaining(['GROSS', 'REFUND', 'COMMISSION', 'NET']),
    }]);
    const negative = row('OLD', { deductions: 9501, net: -1 });
    expect((await compare([negative])).body.rows[0]).toMatchObject({ calculatedNet: -1, issues: [] });
    expect((await compare([diff])).body).toEqual(body);
    expect(await snapshot()).toEqual(before);
  });

  it('çevrimdışı ödeme, açık, reddedilmiş ve eksik siparişleri ayırır', async () => {
    const rows = ['CASH', 'OPEN', 'STOP', 'NONE'].map(id => row(id));
    const { body } = await compare(rows);
    expect(body.rows).toHaveLength(rows.length);
    for (const [index, issue] of ['NOT_ONLINE', 'OPEN', 'CANCELLED', 'MISSING'].entries()) {
      expect(body.rows).toContainEqual(expect.objectContaining({ ...rows[index], issues: expect.arrayContaining([issue]) }));
    }
  });

  it('diğer işletme aynı mağaza koduyla bile mali verilere ulaşamaz', async () => {
    const rows = [row('OLD')];
    await b.api.post(route(a)).send({ remoteBranch, rows }).expect(404);
    const { body } = await b.api.post(route(b)).send({ remoteBranch, rows }).expect(200);
    expect(body.rows).toEqual([{
      ...rows[0], localGross: null, localRefund: null, estimatedCommission: null, calculatedNet: 9375, issues: ['MISSING'],
    }]);
    await compare(rows, 409, 'A2');
  });

  it('tekil kimlik, tutar ve satır sınırlarını denetler', async () => {
    const rows = Array.from({ length: 501 }, (_, i) => row('S-' + i));
    for (const invalid of [[], rows, [row('OLD'), row('OLD')], [row('')], [row('OLD', { refund: 10001 })],
      [row('OLD', { net: 0.5 })], [row('OLD', { gross: '10000' })], [row('OLD', { deductions: null })]]) {
      await compare(invalid, 400);
    }
    for (const field of ['gross', 'refund', 'commission', 'deductions']) {
      await compare([row('OLD', { [field]: -1 })], 400);
    }
    expect((await compare(rows.slice(0, 500))).body.rows).toHaveLength(500);
  });
});
