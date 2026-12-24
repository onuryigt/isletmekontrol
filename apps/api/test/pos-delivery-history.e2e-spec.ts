import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/db/prisma.service';
import { createTestApp } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(120000);
describe('Geçmiş paket siparişleri · süzgeç, istatistik, dışa aktarma, ödeme atama', () => {
  let app: INestApplication, a: DeliveryKit, b: DeliveryKit;
  let delivered: string, pending: string;
  beforeAll(async () => {
    app = await createTestApp(); a = await deliveryKit(app); b = await deliveryKit(app, 'Başka paket şubesi');
    delivered = (await a.post('/orders', a.order({ ...await a.address(), orderType: 'DELIVERY' }))).body.id;
    for (const step of ['approve', 'prepared', 'handover', 'deliver']) await a.act(delivered, step);
    pending = (await a.post('/orders', a.order({ paymentChannel: 'ONLINE', confirmedOnlineKurus: 10000 }))).body.id;
  });
  afterAll(async () => app?.close());
  const history = (query = '') => a.api.get(a.panel + '/history?all=1' + query).expect(200).then(r => r.body);

  it('tüm zamanlar listesi, istatistik ve süzgeçler', async () => {
    const all = await history();
    expect(all.total).toBe(2);
    expect(all.orders.map((o: { id: string }) => o.id)).toEqual([pending, delivered]);
    expect(all.stats).toMatchObject({ count: 2, delivered: 1, revenue: 10000, averageBasket: 10000, cancelBp: 0 });
    expect(all.canFixPayment).toBe(true);
    expect((await history('&status=DONE')).orders.map((o: { id: string }) => o.id)).toEqual([delivered]);
    expect((await history('&courier=DELIVERED')).orders.map((o: { id: string }) => o.id)).toEqual([delivered]);
    expect((await history('&payment=ONLINE')).orders.map((o: { id: string }) => o.id)).toEqual([pending]);
    expect((await history('&payment=CARD')).total).toBe(0);
    expect((await history('&q=0000')).orders.map((o: { id: string }) => o.id)).toEqual([delivered]);
    expect((await history('&q=Deneme')).orders.map((o: { id: string }) => o.id)).toEqual([delivered]);
    const number = all.orders[1].number;
    expect((await history('&q=' + number)).orders.map((o: { id: string }) => o.id)).toEqual([delivered]);
    expect((await history('&pageSize=1&page=1')).orders.map((o: { id: string }) => o.id)).toEqual([delivered]);
    await a.api.get(a.panel + '/history?status=YOK').expect(400);
    const today = await a.api.get(a.panel + '/history').expect(200);
    expect(today.body.range).toEqual(expect.objectContaining({ from: expect.any(String) }));
  });

  it('ayrıntı, XLSX ve şube sınırı', async () => {
    const d = (await a.api.get(a.panel + '/history/' + delivered).expect(200)).body;
    expect(d).toMatchObject({ id: delivered, status: 'DELIVERED', paymentChannel: 'CASH', courierState: 'DELIVERED', canFixPayment: true, name: 'Deneme müşteri' });
    expect(d.lines).toHaveLength(1);
    const x = await a.api.get(a.panel + '/history/export?all=1&status=DONE').expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    await b.api.get(a.panel + '/history').expect(r => expect([403, 404]).toContain(r.status));
    await a.api.get(a.panel + '/history/' + b.branchId).expect(404);
  });

  it('ödeme atama: tahsilat, satış ödemesi ve denetim kaydı birlikte değişir', async () => {
    await a.api.post(a.panel + '/history/' + pending + '/payment').send({ paymentChannel: 'CARD' }).expect(409);
    await a.api.post(a.panel + '/history/' + delivered + '/payment').send({ paymentChannel: 'CASH' }).expect(409);
    await a.api.post(a.panel + '/history/' + delivered + '/payment').send({ paymentChannel: 'BITCOIN' }).expect(400);
    await a.api.post(a.panel + '/history/' + delivered + '/payment').send({ paymentChannel: 'CARD', reason: 'Kurye kartla aldı' }).expect(200);
    expect((await history('&payment=CARD')).orders.map((o: { id: string }) => o.id)).toEqual([delivered]);
    await app.get(PrismaService).run({ accountId: a.accountId }, async db => {
      const d = await db.posDelivery.findUniqueOrThrow({ where: { id: delivered }, include: { ticket: { select: { saleId: true } } } });
      const payments = await db.posTicketPayment.findMany({ where: { ticketId: d.ticketId, status: 'SUCCESS' } });
      expect(payments.map(p => [p.kind, p.name, p.tendered])).toEqual([['CARD', 'Teslimde kart', null]]);
      expect(d.ticket.saleId).toBeTruthy();
      const sale = await db.salePayment.findMany({ where: { saleId: d.ticket.saleId! } });
      expect(sale.map(p => [p.method, p.label])).toEqual([['CARD', 'Teslimde kart']]);
      const log = await db.auditLog.findFirstOrThrow({ where: { accountId: a.accountId, action: 'pos.delivery_payment_fixed', entityId: delivered } });
      expect(log.meta).toMatchObject({ from: 'CASH', to: 'CARD', amount: 10000, reason: 'Kurye kartla aldı', changes: { paymentMethod: { before: 'CASH', after: 'CARD' } } });
    });
  });
});
