/**
 * Toplu fiyat yazımı sürerken aynı ürünlere gelen başka değişiklikler: hiçbiri
 * diğerini sessizce ezmez, iki toplu yazım birbirini kilitlemez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120_000);

describe('Toplu fiyat ve eşzamanlı değişiklik', () => {
  let app: INestApplication;
  let kitDb: Client;
  let db: Client;
  let other: Client;
  let k: DeliveryKit;
  let n = 0;
  const one = async (sql: string, args: unknown[]) => (await db.query(sql, args)).rows[0];
  /** Kimlik sırasına dizili ürünler. */
  const items = async (count: number) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) ids.push((await k.api.post('/pos/menu/items').send({ businessId: k.businessId, name: `Yarış ${++n}`, price: 1_000 }).expect(201)).body.id);
    return ids.sort();
  };
  const bulk = (rows: object[], extra: object = {}) => k.api.put('/pos/menu/items/bulk').send({ businessId: k.businessId, items: rows, ...extra });
  const file = (rows: object[]) => k.api.post('/pos/menu/price-import').send({ businessId: k.businessId, dryRun: false, rows });
  const branchRow = (id: string) => one('SELECT price, available FROM pos_menu_item_prices WHERE item_id = $1 AND branch_id = $2', [id, k.branchId]);
  const price = async (id: string) => (await one('SELECT price FROM pos_menu_items WHERE id = $1', [id])).price;
  /** İsteği gönderir; kilitte bekleyen bağlantı sayısı `waiting` olunca döner. */
  const blocked = async <T>(req: PromiseLike<T>, waiting: number) => {
    const result = Promise.resolve(req);
    result.catch(() => undefined);
    for (let i = 0; i < 200; i++) {
      const { c } = await one("SELECT count(*)::int AS c FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'", []);
      if (c >= waiting) return { result };
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('İstek kilitte beklemedi');
  };

  beforeAll(async () => {
    ({ app, db: kitDb } = await kitchenApp());
    k = await deliveryKit(app, 'Yarış Market');
    db = new Client({ connectionString: testEnv().ownerUrl });
    other = new Client({ connectionString: testEnv().ownerUrl });
    await Promise.all([db.connect(), other.connect()]);
  });
  afterEach(() => other.query('ROLLBACK'));
  afterAll(async () => {
    await other?.end();
    await db?.end();
    await kitDb?.end();
    await app?.close();
  });

  it('geri alma sürerken kaydedilen yeni fiyat ve KDV ezilmez', async () => {
    const [a, b] = await items(2);
    const { batchId } = (await bulk([{ id: a, price: 2_000 }, { id: b, price: 2_000, taxRateBp: 2_000 }]).expect(200)).body;
    await other.query('BEGIN');
    await other.query('UPDATE pos_menu_items SET price = 3333, tax_rate_bp = 100 WHERE id = $1', [b]);
    const undo = await blocked(k.api.post(`/pos/menu/price-batches/${batchId}/undo`).send({}).expect(200), 1);
    await other.query('COMMIT');
    expect((await undo.result).body).toMatchObject({ prices: 1, taxes: 0, skipped: [expect.any(String)] });
    expect(await price(a)).toBe(1_000);
    expect(await one('SELECT price, tax_rate_bp FROM pos_menu_items WHERE id = $1', [b])).toEqual({ price: 3_333, tax_rate_bp: 100 });
  });

  it('dosya yazılırken satışa kapatılan ürün dosyanın fiyatını da satış durumunu da korur', async () => {
    const [a, b] = await items(2);
    const rows = (p: number) => [a, b].map((id, i) => ({ row: i + 2, id, branches: [{ branchId: k.branchId, price: p }] }));
    await file(rows(20)).expect(200);
    await other.query('BEGIN');
    await other.query('UPDATE pos_menu_item_prices SET price = price WHERE item_id = $1', [b]);
    const upload = await blocked(file(rows(30)).expect(200), 1);
    const close = await blocked(k.api.put(`/pos/menu/items/${a}/branches/${k.branchId}`).send({ available: false }).expect(200), 2);
    await other.query('COMMIT');
    await Promise.all([upload.result, close.result]);
    expect(await branchRow(a)).toEqual({ price: 3_000, available: false });
  });

  it('dosyadan hemen önce kaydedilen fiyat geri almada geri gelir', async () => {
    const [a] = await items(1);
    await other.query('BEGIN');
    await other.query('UPDATE pos_menu_items SET price = 1500 WHERE id = $1', [a]);
    const upload = await blocked(file([{ row: 2, id: a, price: '20' }]).expect(200), 1);
    await other.query('COMMIT');
    const { batchId } = (await upload.result).body;
    expect(await price(a)).toBe(2_000);
    await k.api.post(`/pos/menu/price-batches/${batchId}/undo`).send({}).expect(200);
    expect(await price(a)).toBe(1_500);
  });

  it.each([['aynı', 1], ['ters', -1]])('dosya sürerken zamanı gelen fiyatlar kasada geçer, ikisi de tamamlanır (%s sıra)', async (_, dir) => {
    const ids = await items(6);
    const order = dir === 1 ? ids : [...ids].reverse();
    await other.query('BEGIN');
    await other.query('UPDATE pos_menu_items SET price = price WHERE id = $1', [ids[3]]);
    const upload = await blocked(bulk(order.map((id) => ({ id, price: 2_000 }))).expect(200), 1);
    for (const [i, id] of ids.entries())
      await db.query(`INSERT INTO pos_menu_price_schedules (id, account_id, business_id, item_id, price, effective_from, created_at) VALUES (gen_random_uuid(), $1, $2, $3, 4000, now() at time zone 'utc' - interval '1 second', now() + $4 * interval '1 second')`, [k.accountId, k.businessId, id, i]);
    const till = await blocked(k.t.get('/pos/menu/terminal').expect(200), 2);
    await other.query('COMMIT');
    await Promise.all([upload.result, till.result]);
    for (const id of ids) expect(await price(id)).toBe(4_000);
  });

  it('fiyat sürümü açıkken toplu fiyat, yayın ve ürün kartındaki şube fiyatı birbirini kilitlemez', async () => {
    const ids = await items(6);
    const versioning = (enabled: boolean) => k.api.put('/pos/price-versions/setting').send({ businessId: k.businessId, enabled }).expect(200);
    await versioning(true);
    await bulk(ids.map((id) => ({ id, price: 2_000 }))).expect(200);
    const draft = (await k.api.get('/pos/price-versions').query({ businessId: k.businessId, status: 'DRAFT' }).expect(200)).body.versions[0];
    const own = (id: string, p: number) => k.api.put(`/pos/menu/items/${id}/branches/${k.branchId}`).send({ price: p }).expect(200);
    await other.query('BEGIN');
    await other.query('UPDATE pos_menu_items SET price = price WHERE id = $1', [ids[3]]);
    const publish = await blocked(k.api.post(`/pos/price-versions/${draft.id}/publish`).send({}).expect(200), 1);
    const card = await blocked(own(ids[0], 5_000), 2);
    const next = await blocked(bulk(ids.map((id) => ({ id, price: 6_000 }))).expect(200), 3);
    const card2 = await blocked(own(ids[5], 5_000), 4);
    await other.query('COMMIT');
    await Promise.all([publish.result, card.result, next.result, card2.result]);
    for (const id of ids) expect(await price(id)).toBe(2_000);
    const after = (await k.api.get('/pos/price-versions').query({ businessId: k.businessId, status: 'DRAFT' }).expect(200)).body.versions[0];
    expect(after.itemCount).toBe(8);
    await versioning(false);
  });
});
