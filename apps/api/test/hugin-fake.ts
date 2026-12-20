/**
 * Sahte Hugin yazar kasası: Cloud Link cihazının sunucumuza yaptığı istekleri
 * taklit eder (cls-demo sözleşmesi). Gerçek cihaz davranışı değildir; fiş ve Z
 * numarası alan adları (receiptNo, zNo) doğrulanmamıştır (docs/pos-yazarkasa.md).
 */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

export type HuginOrder = {
  documentTitle: string;
  documentType: string;
  items: { name: string; amount: string; vatRate: number }[];
  allowedPaymentTypes: string[];
  totals: { documentTotal: string };
};

export function fakeHugin(app: () => INestApplication, key: string) {
  const http = () => request(app().getHttpServer());
  const k = (r: request.Test) => r.set('X-ApiKey', key);
  const device = {
    list: (status = 200) => k(http().get('/hugin/v1/orders')).expect(status),
    fetch: (id: string, status = 200) => k(http().get('/hugin/v1/orders/' + id)).expect(status),
    fail: (id: string, body: object = { code: 'ERR_PAPER', title: 'Kâğıt bitti', description: 'Rulo değiştirin.' }, status = 200) =>
      k(http().post('/hugin/v1/orders/' + id + '/result')).send(body).expect(status),
    sell: (body: object, status = 200) => k(http().post('/hugin/v1/sales')).send(body).expect(status),
    /** Cihazın kestiği fişi bildiren satış gövdesi. */
    saleOf: (o: HuginOrder, extra: Record<string, unknown> = {}) => ({
      saleType: o.documentType, documentTitle: o.documentTitle,
      items: o.items.map(i => ({ name: i.name, quantity: 1, unit: 'AD', unitPrice: i.amount, amount: i.amount, vatRate: i.vatRate })),
      totals: { documentTotal: o.totals.documentTotal, netTotal: o.totals.documentTotal },
      ...extra,
    }),
    /** Listedeki ilk emri çeker; kimliği ve gövdesi döner. */
    async take() {
      const list = await device.list(200);
      const id = list.body.data.orders[0].orderId as string;
      return { id, summary: list.body.data.orders[0], order: (await device.fetch(id)).body.data as HuginOrder };
    },
    /** Emri çek, fişi kes, satışı bildir. */
    async complete(extra: Record<string, unknown> = { receiptNo: 'F-0001', zNo: 'Z-0007' }) {
      const t = await device.take();
      return { ...t, sale: (await device.sell(device.saleOf(t.order, extra))).body };
    },
  };
  return device;
}
