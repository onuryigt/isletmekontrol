/**
 * Müşteri kartında maliyet ve geçmişten tekrar: maliyet yalnız ödenen siparişlerin
 * satış kalemlerinden hesaplanır, iade geliri azaltır, stok değerini göremeyen
 * maliyeti göremez; geçmişteki paket siparişi seçeneğiyle birlikte yeniden açılabilir.
 */
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { type DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(180_000);

describe('Müşteri kartı: maliyet ve geçmişten tekrar', () => {
  let app: INestApplication, db: Client, a: DeliveryKit, b: DeliveryKit, customerId: string;
  const costUrl = (k: DeliveryKit, id: string) => `${k.panel}/customers/${id}/cost`;
  const cost = async () => (await a.api.get(costUrl(a, customerId)).expect(200)).body;
  const history = async () => (await a.t.get(`${a.root}/customers/${customerId}`).expect(200)).body.history.orders as { ticketId: string; status: string; repeat: unknown }[];
  const made = async (extra: object) => (await a.post('/orders', a.order({ customerId, ...extra }))).body as { id: string; ticketId: string };
  const deliver = async (id: string) => {
    for (const step of ['approve', 'prepared', 'deliver']) await a.act(id, step, step === 'approve' ? { minutes: 15 } : {});
  };

  beforeAll(async () => {
    ({ app, db } = await kitchenApp());
    a = await deliveryKit(app, 'Maliyetli müşteri');
    b = await deliveryKit(app, 'Maliyet rakibi');
    ({ customerId } = await a.address());
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('stok kapalıyken ve reçete yokken maliyet uydurulmaz', async () => {
    const first = await made({ items: [{ ...a.line, quantity: 2 }] });
    await deliver(first.id);
    expect(await cost()).toMatchObject({ state: 'STOCK_OFF', cost: null });
    await a.api.put('/modules/STOCK').send({ enabled: true }).expect(200);
    expect(await cost()).toMatchObject({ state: 'OK', cost: null, grossProfit: null, covered: 0, lines: 1 });
  });

  it('ödenen siparişlerin tahmini maliyeti ve kârı; iade geliri azaltır, iptal ve başka müşteri karışmaz', async () => {
    const { businessId } = a;
    const unitId = (await a.api.get('/stock/units').expect(200)).body.items.find((u: { abbreviation: string }) => u.abbreviation === 'adet').id;
    const categoryId = (await a.api.post('/stock/categories').send({ businessId, name: 'Hammadde' }).expect(201)).body.id;
    const productId = (await a.api.post('/stock/products').send({ businessId, categoryId, name: 'Et', unitId, type: 'RAW' }).expect(201)).body.id;
    await a.api.post(`/stock/products/${productId}/costs`).send({ unitId, unitCost: 1_500 }).expect(201);
    const { productKey } = (await a.api.get('/pos/menu').query({ businessId }).expect(200)).body.items.find((i: { id: string }) => i.id === a.item);
    await a.api.post('/stock/recipes').send({ businessId, kind: 'MENU', productKey, name: 'Örnek ürün', lines: [{ productId, quantity: 2, unitId }] }).expect(201);
    const no = await made({});
    await a.act(no.id, 'reject', { reason: 'Kapalı' });
    await a.post('/customer', { name: 'Başka Müşteri', kind: 'Bireysel', phone: '05310000091' });
    const other = (await a.post('/customers', { query: '05310000091' })).body[0].id;
    await deliver((await a.post('/orders', a.order({ customerId: other }))).body.id);
    // 2 adet, adedi 100 ₺ (KDV %10): KDV hariç 181,82 ₺; maliyet 2 × 2 × 15 ₺.
    expect(await cost()).toMatchObject({ state: 'OK', cost: 6_000, base: 18_182, grossProfit: 12_182, margin: 67, covered: 1, lines: 1 });

    // Kasadaki adisyon da sayılır; birinin iadesi geliri azaltır, stoğa dönmeyen malzemenin maliyeti kalır.
    const cash = (await a.api.get('/pos/payment-methods').query({ businessId }).expect(200)).body.methods.find((m: { kind: string }) => m.kind === 'CASH').id;
    let ticket = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const run = async (body: Record<string, unknown>) => { ticket = (await a.kit.cmd(a.t, ticket, body)).ticket; };
    await run({ type: 'SET_CUSTOMER', customer: a.customer.phone });
    await run({ type: 'ADD_ITEM', ...a.line, quantity: 2 });
    await run({ type: 'PAY', paymentMethodId: cash, amount: ticket.total });
    expect(await cost()).toMatchObject({ cost: 12_000, base: 36_364, grossProfit: 24_364 });
    await run({ type: 'REFUND', lines: [{ lineId: ticket.lines[0].id, quantity: 1 }], reason: 'Ürün hatalı', restock: false });
    expect(await cost()).toMatchObject({ cost: 12_000, base: 27_273, grossProfit: 15_273 });
  });

  it('stok değerini göremeyen maliyeti göremez; başka işletme kartı açamaz', async () => {
    await a.api.post('/roles').send({ name: 'Maliyetsiz yönetici', permissions: [{ permission: 'POS_MANAGE', scope: 'BRANCH' }] }).expect(201);
    const who = await a.kit.invite('Maliyetsiz yönetici', [{ branchId: a.branchId }], 'Maliyet Görmez');
    const seen = (await a.kit.api(who).get(costUrl(a, customerId)).expect(200)).body;
    expect(seen).toMatchObject({ state: 'NO_PERMISSION', cost: null, grossProfit: null, base: null });
    await b.api.get(costUrl(b, customerId)).expect(404);
    await b.api.get(costUrl(a, customerId)).expect(404);
  });

  it('geçmişteki her paket siparişi tekrar için sepetini verir; kasadaki adisyon vermez', async () => {
    const old = await made({ items: [{ ...a.line, quantity: 3 }], note: 'Zile basma', paymentChannel: 'CARD' });
    await made({ items: [a.line] });
    const open = (await a.t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    await a.kit.cmd(a.t, open, { type: 'SET_CUSTOMER', customer: a.customer.phone });
    const rows = await history();
    expect(rows.find((o) => o.ticketId === old.ticketId)!.repeat).toMatchObject({
      items: [{ menuItemId: a.item, quantity: 3 }], paymentChannel: 'CARD', note: 'Zile basma', ticket: { orderType: 'TAKEAWAY', total: 30_000 },
    });
    expect(rows.find((o) => o.ticketId === open.id)!.repeat).toBeNull();
    // Dönen sepet olduğu gibi yeni siparişe gider.
    const { items } = rows.find((o) => o.ticketId === old.ticketId)!.repeat as { items: object[] };
    const again = await made({ items });
    expect((await a.t.get('/pos/tickets/' + again.ticketId).expect(200)).body.total).toBe(30_000);
  });
});
