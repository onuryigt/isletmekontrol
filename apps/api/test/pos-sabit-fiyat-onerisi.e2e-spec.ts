/** Hep aynı fiyattan satılan açık fiyatlı ürüne sabit fiyat önerisi (docs/sozlesme/sabit-fiyat-onerisi.md). */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('sabit fiyat önerisi', () => {
  let k: Pos5, pasta: any, source: string, n = 0;
  const api = () => k.kit.api(k.A);
  const list = async () => (await api().get('/pos/menu/steady-prices').query({ businessId: k.A.businessId }).expect(200)).body.items;
  const keep = (body: object, status = 200) => api().post('/pos/menu/steady-prices/keep').send({ businessId: k.A.businessId, itemId: pasta.id, ...body }).expect(status);
  const sold = async (price: number, daysAgo: number, times: number, o: { type?: string; treat?: boolean; inBundle?: boolean } = {}) => {
    for (let i = 0; i < times; i++) {
      const { rows } = await k.db.query(
        `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, total, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now() - make_interval(days => $6), (now() AT TIME ZONE 'Europe/Istanbul')::date - $6::int, $7::"SaleType", $8, now()) RETURNING id`,
        [k.A.accountId, k.A.businessId, k.A.branchId, source, `st${++n}`, daysAgo, o.type ?? 'SALE', price]);
      await k.db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, product_key, quantity, unit_price, total, treat, in_bundle) VALUES (gen_random_uuid(), $1, $2, 'x', $3, 1, $4, $4, $5, $6)`, [k.A.accountId, rows[0].id, pasta.productKey, price, o.treat ?? false, o.inBundle ?? false]);
    }
  };

  beforeAll(async () => {
    k = await pos5Setup('Sabit Fiyat Pastanesi');
    pasta = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Günün pastası', price: 0, taxRateBp: 1_000, openPrice: true }).expect(201)).body;
    source = (await k.db.query(`INSERT INTO sales_sources (id, account_id, business_id, branch_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Test', 'API', now()) RETURNING id`, [k.A.accountId, k.A.businessId, k.A.branchId])).rows[0].id;
    for (let d = 1; d <= 28; d += 3) await sold(40_000, d, 2);
    await sold(99_000, 0, 1, { treat: true });
    await sold(98_000, 0, 1, { type: 'RETURN' });
    await sold(97_000, 75, 5);
    await sold(12_000, 0, 30, { inBundle: true });
  });
  afterAll(async () => k?.close());

  it('ikram, iade, menü payı ve eski satış sayılmaz; öneri fiyatıyla gelir', async () => {
    expect(await list()).toEqual([{ itemId: pasta.id, name: 'Günün pastası', price: 40_000, sales: 20, days: 10, others: 0 }]);
  });

  it('"sorulmaya devam etsin" öneriyi kaldırır, geri alınır; başka işletme yazamaz', async () => {
    await keep({ price: 40_000 });
    expect(await list()).toEqual([]);
    await keep({ price: null });
    expect(await list()).toHaveLength(1);
    await keep({ itemId: k.items.cay, price: 1 }, 404);
    await api().get('/pos/menu/steady-prices').query({ businessId: randomUUID() }).expect(404);
  });

  it('fiyat taslağa yazılacaksa, şubenin ya da fiyat listesinin ayrı fiyatı varsa önerilmez', async () => {
    const versioning = (enabled: boolean) => api().put('/pos/price-versions/setting').send({ businessId: k.A.businessId, enabled }).expect(200);
    await versioning(true);
    expect(await list()).toEqual([]);
    await versioning(false);
    await api().put(`/pos/menu/items/${pasta.id}/branches/${k.A.branchId}`).send({ price: 41_000 }).expect(200);
    expect(await list()).toEqual([]);
    await api().put(`/pos/menu/items/${pasta.id}/branches/${k.A.branchId}`).send({ price: null }).expect(200);
    expect(await list()).toHaveLength(1);
    const garden = (await api().post('/pos-admin/price-lists').send({ businessId: k.A.businessId, name: 'Bahçe' }).expect(201)).body;
    await api().put(`/pos-admin/price-lists/${garden.id}/prices`).send({ prices: [{ target: `item:${pasta.id}`, price: 45_000 }] }).expect(200);
    expect(await list()).toEqual([]);
    await api().put(`/pos-admin/price-lists/${garden.id}/prices`).send({ prices: [{ target: `item:${pasta.id}`, price: null }] }).expect(200);
    expect(await list()).toHaveLength(1);
  });

  it('satış kanalında ayrı fiyatı olan ürün önerilmez', async () => {
    await k.db.query(`INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price) VALUES (gen_random_uuid(), $1, $2, 'TAKEAWAY', $3, 43000)`, [k.A.accountId, k.A.branchId, `item:${pasta.id}`]);
    expect(await list()).toEqual([]);
    await k.db.query('DELETE FROM pos_channel_prices WHERE target = $1', [`item:${pasta.id}`]);
    expect(await list()).toHaveLength(1);
  });

  it('kabul edilince kasa fiyat sormadan ekler ve öneri düşer', async () => {
    await api().patch(`/pos/menu/items/${pasta.id}`).send({ openPrice: false, price: 40_000 }).expect(200);
    const t = await k.ticketWith(k.W(), [[pasta.id, 1]]);
    expect(t.lines[0]).toMatchObject({ name: 'Günün pastası', unitPrice: 40_000 });
    expect(await list()).toEqual([]);
  });
});
