/** Fiyatı satışta yazılan ürünün sık yazılan fiyatları kasa menüsüyle gelir (docs/sozlesme/sik-fiyat.md). */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('sık yazılan fiyatlar', () => {
  let k: Pos5, pasta: { id: string; productKey: string }, source: string, n = 0;
  const api = () => k.kit.api(k.A);
  const menu = async () => (await k.M().get('/pos/menu/terminal').expect(200)).body.items as any[];
  const sold = async (key: string, price: number, times: number, o: { daysAgo?: number; type?: string; treat?: boolean } = {}) => {
    for (let i = 0; i < times; i++) {
      const { rows } = await k.db.query(
        `INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, total, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now() - make_interval(days => $6), (now() AT TIME ZONE 'Europe/Istanbul')::date - $6::int, $7::"SaleType", $8, now()) RETURNING id`,
        [k.A.accountId, k.A.businessId, k.A.branchId, source, `sf${++n}`, o.daysAgo ?? 2, o.type ?? 'SALE', price]);
      await k.db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, product_key, quantity, unit_price, total, treat) VALUES (gen_random_uuid(), $1, $2, 'x', $3, 1, $4, $4, $5)`, [k.A.accountId, rows[0].id, key, price, o.treat ?? false]);
    }
  };

  beforeAll(async () => {
    k = await pos5Setup('Açık Fiyatlı Pastane');
    pasta = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name: 'Kiloluk pasta', price: 0, taxRateBp: 1_000, openPrice: true }).expect(201)).body;
    source = (await k.db.query(`INSERT INTO sales_sources (id, account_id, business_id, branch_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Test', 'API', now()) RETURNING id`, [k.A.accountId, k.A.businessId, k.A.branchId])).rows[0].id;
  });
  afterAll(async () => k?.close());

  it('son 30 günde en az iki satışta yazılan en sık dört fiyat küçükten büyüğe gelir', async () => {
    const key = pasta.productKey;
    await sold(key, 40_000, 5); await sold(key, 25_000, 4); await sold(key, 60_000, 3); await sold(key, 30_000, 3); await sold(key, 90_000, 2);
    await sold(key, 77_700, 1);                          // bir kez yazılan
    await sold(key, 11_100, 9, { daysAgo: 45 });         // eski
    await sold(key, 22_200, 9, { daysAgo: 0 });          // bugün: pencere gün boyu sabit
    await sold(key, 33_300, 9, { type: 'RETURN' });
    await sold(key, 44_400, 9, { treat: true });
    const items = await menu();
    expect(items.find((i) => i.id === pasta.id).frequentPrices).toEqual([25_000, 30_000, 40_000, 60_000]);
    expect(items.find((i) => i.id === k.items.cay)).not.toHaveProperty('frequentPrices');
  });
});
