/**
 * Kasadan adisyon açmadan zayi: reçete stoktan düşer, satış yazılmaz, onay ve rol sınırı
 * adisyondaki zayiyle aynıdır; giren kişi 30 dakika içinde geri alır.
 */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('adisyonsuz zayi', () => {
  let k: Pos5;
  const reason = 'Kırılma ya da dökülme';
  const waste = (who: ReturnType<Pos5['W']>, body: object) => who.post('/pos/waste').send({ clientOpId: randomUUID(), reason, ...body });
  const stock = async (ticketId: string) => (await k.db.query('SELECT base_quantity::float AS q, cost_amount FROM stock_wastes WHERE pos_ticket_id = $1', [ticketId])).rows;
  const net = async () => (await k.db.query("SELECT COALESCE(sum(quantity), 0)::float8 AS q FROM stock_movements WHERE source_type = 'SALE_WASTE' AND account_id = $1", [k.A.accountId])).rows[0].q;

  beforeAll(async () => {
    k = await pos5Setup('Zayi Kafe', ['STOCK']);
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    const unitId = (await api.get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const categoryId = (await api.post('/stock/categories').send({ businessId, name: 'Hammadde' }).expect(201)).body.id;
    const productId = (await api.post('/stock/products').send({ businessId, categoryId, name: 'Kebaplık et', unitId, type: 'RAW' }).expect(201)).body.id;
    await api.post(`/stock/products/${productId}/costs`).send({ unitId, unitCost: 5_000 }).expect(201);
    const productKey = (await api.get('/pos/menu').query({ businessId }).expect(200)).body.items.find((i: any) => i.id === k.items.kebap).productKey;
    await api.post('/stock/recipes').send({ businessId, kind: 'MENU', productKey, name: 'Kebap', lines: [{ productId, quantity: 2, unitId }] }).expect(201);
    await api.put('/stock/sale-deduction/settings').send({ businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
  });
  afterAll(async () => k?.close());

  it('ürün satılmadan stoktan düşer; açık adisyon, ciro ve mutfak fişi oluşmaz; geri alınınca stok döner', async () => {
    await k.M().put('/pos/stock-outs').send({ menuItemId: k.items.kebap, out: true, remaining: 5 }).expect(200);
    const left = async () => (await k.db.query('SELECT remaining FROM pos_stock_outs WHERE menu_item_id = $1', [k.items.kebap])).rows[0].remaining;
    const clientOpId = randomUUID();
    const body = { clientOpId, items: [{ menuItemId: k.items.kebap, quantity: 2 }, { menuItemId: k.items.cay, quantity: 1 }] };
    const r = (await waste(k.M(), body).expect(200)).body;
    expect(r).toMatchObject({ count: 2, amount: 62_000, duplicate: false });
    expect(await stock(r.ticketId)).toEqual([{ q: 4, cost_amount: 20_000 }]);
    expect(await net()).toBe(-4);
    expect(await left()).toBe(3);
    const sale = await k.saleOf(r.ticketId);
    expect(sale).toMatchObject({ status: 'CANCELLED', total: 0 });
    expect((await k.db.query("SELECT count(*)::int AS n FROM pos_tickets WHERE status = 'OPEN' AND account_id = $1", [k.A.accountId])).rows[0].n).toBe(0);
    expect((await k.db.query('SELECT count(*)::int AS n FROM pos_kitchen_items WHERE ticket_id = $1', [r.ticketId])).rows[0].n).toBe(0);

    expect((await waste(k.M(), body).expect(200)).body).toMatchObject({ ticketId: r.ticketId, duplicate: true });
    expect(await net()).toBe(-4);

    expect((await k.W().post(`/pos/waste/${r.ticketId}/undo`).send({ clientOpId: randomUUID() }).expect(403)).body.code).toBe('POS_UNDO_NOT_YOURS');
    const undo = { clientOpId: randomUUID() };
    expect((await k.M().post(`/pos/waste/${r.ticketId}/undo`).send(undo).expect(200)).body).toMatchObject({ count: 2, duplicate: false });
    expect((await k.M().post(`/pos/waste/${r.ticketId}/undo`).send(undo).expect(200)).body.duplicate).toBe(true);
    expect((await k.M().post(`/pos/waste/${r.ticketId}/undo`).send({ clientOpId: randomUUID() }).expect(400)).body.code).toBe('POS_UNDO_INVALID');
    expect(await net()).toBe(0);
    expect(await stock(r.ticketId)).toEqual([]);
    expect(await left()).toBe(5);
    expect(await k.saleOf(r.ticketId)).toBeUndefined();
  });

  it('yetkisi olmayan kişi onayla girer; onaysız deneme iz bırakmaz; sebep zorunludur', async () => {
    const count = async () => (await k.db.query('SELECT count(*)::int AS n FROM pos_tickets WHERE account_id = $1', [k.A.accountId])).rows[0].n;
    const before = await count();
    const items = [{ menuItemId: k.items.tatli, quantity: 1 }];
    expect((await waste(k.W(), { items }).expect(403)).body).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'WASTE', amount: 10_000 });
    expect((await waste(k.M(), { items, reason: undefined }).expect(400)).body.code).toBe('POS_REASON_REQUIRED');
    await waste(k.M(), { items: [] }).expect(400);
    expect(await count()).toBe(before);
    const r = (await waste(k.W(), { items, ...k.approve() }).expect(200)).body;
    expect((await k.db.query('SELECT action, amount FROM pos_approvals WHERE ticket_id = $1', [r.ticketId])).rows).toEqual([{ action: 'WASTE', amount: 10_000 }]);
    const log = (await k.kit.api(k.A).get('/pos/ops/log').query({ businessId: k.A.businessId }).expect(200)).body.events;
    expect(log.find((e: any) => e.type === 'WASTE_LINE' && e.ticketId === r.ticketId)).toMatchObject({ amount: 10_000 });
  });

  it('aynı anda iki kez gelen istek bir kez yazılır; normal adisyon bu yolla geri alınmaz', async () => {
    const body = { clientOpId: randomUUID(), items: [{ menuItemId: k.items.cay, quantity: 1 }] };
    const both = await Promise.all([waste(k.M(), body), waste(k.M(), body)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both[0].body.ticketId).toBe(both[1].body.ticketId);
    const t = await k.ticketWith(k.M(), [[k.items.cay, 1]]);
    expect((await k.M().post(`/pos/waste/${t.id}/undo`).send({ clientOpId: randomUUID() }).expect(400)).body.code).toBe('POS_UNDO_INVALID');
  });
});
