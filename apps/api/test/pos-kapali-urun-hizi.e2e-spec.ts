/** Şubede ürünlerin çoğu satışa kapalıyken kurulum durumu ve dış okuma. Eski sorgu 10.000 üründe 7 saniye sürüp 503 veriyordu. */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';

import { testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';
import { kitchenApp } from './pos6-kit';

jest.setTimeout(120_000);

describe('Kapalı ürünü çok şube', () => {
  let app: INestApplication;
  let kitDb: Client;
  let db: Client;
  let k: DeliveryKit;
  let neighbours: string[] = [];

  beforeAll(async () => {
    ({ app, db: kitDb } = await kitchenApp());
    k = await deliveryKit(app, 'Kapalı Reyon');
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await db.query('SET session_replication_role = replica');
    // İstatistik yalnız küçük işletmeleri görmüşken katalog doldurulur: kötü planı seçtiren durum budur.
    const small = await db.query(`INSERT INTO pos_menu_items SELECT n.* FROM (SELECT to_jsonb(r) AS row FROM pos_menu_items r WHERE business_id = $1 LIMIT 1) one,
      (SELECT gen_random_uuid() AS id FROM generate_series(1, 1000)) b, generate_series(1, 10) i,
      jsonb_populate_record(NULL::pos_menu_items, one.row || jsonb_build_object('id', gen_random_uuid(), 'business_id', b.id, 'name', 'Komşu', 'product_key', 'komşu ' || i, 'code', NULL, 'barcode', NULL)) n RETURNING id`, [k.businessId]);
    neighbours = small.rows.map((r) => r.id);
    await db.query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, available, updated_at)
      SELECT gen_random_uuid(), account_id, id, business_id, random() < 0.9, now() FROM pos_menu_items WHERE id = ANY($1::uuid[])`, [neighbours]);
    await db.query('ANALYZE pos_menu_items, pos_menu_item_prices');
    // Son 10 ürün açık; ötekilerin hepsi bu şubede kapalı.
    await db.query(`INSERT INTO pos_menu_items SELECT n.* FROM (SELECT to_jsonb(r) AS row FROM pos_menu_items r WHERE business_id = $1 LIMIT 1) one, generate_series(1, 10000) i,
      jsonb_populate_record(NULL::pos_menu_items, one.row || jsonb_build_object('id', gen_random_uuid(), 'name', 'Reyon ' || i, 'product_key', 'reyon ' || i, 'code', NULL, 'barcode', NULL, 'price', 1000)) n`, [k.businessId]);
    await db.query(`INSERT INTO pos_menu_item_prices (id, account_id, item_id, branch_id, available, updated_at)
      SELECT gen_random_uuid(), account_id, id, $2, false, now() FROM pos_menu_items WHERE business_id = $1 AND substring(name from '^Reyon (.*)')::int <= 9990`, [k.businessId, k.branchId]);
  });
  afterAll(async () => {
    await db.query('DELETE FROM pos_menu_item_prices WHERE item_id = ANY($1::uuid[])', [neighbours]);
    await db.query('DELETE FROM pos_menu_items WHERE id = ANY($1::uuid[])', [neighbours]);
    await db.end(); await kitDb.end(); await app.close();
  });

  it('kurulum durumu açılır ve yalnız açık ürünleri sayar', async () => {
    const body = (await k.api.get(`/pos/onboarding/${k.branchId}/readiness`).expect(200)).body;
    const [{ n }] = (await db.query(`SELECT count(*)::int AS n FROM pos_menu_items i WHERE business_id = $1 AND active AND archived_at IS NULL AND (price > 0 OR open_price)
      AND id NOT IN (SELECT item_id FROM pos_menu_item_prices WHERE branch_id = $2 AND NOT available)`, [k.businessId, k.branchId])).rows;
    expect(n).toBeGreaterThanOrEqual(10);
    expect(body.checks.find((c: { key: string }) => c.key === 'catalog').detail).toMatch(new RegExp(`^${n} ürün`));
  });

  it('dış okuma açık ürünleri eksiksiz ve bir kez verir', async () => {
    await k.api.put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    const { key } = (await k.api.post('/api-access/keys').send({ name: 'Okuma', scope: 'POS_READ', branchIds: [k.branchId] }).expect(201)).body;
    const names: string[] = [];
    for (let cursor: string | undefined; ;) {
      const { items, nextCursor } = (await request(app.getHttpServer()).get('/v1/pos/catalog').set('Authorization', `Bearer ${key}`).query({ branchId: k.branchId, limit: 4, ...(cursor ? { cursor } : {}) }).expect(200)).body;
      names.push(...items.map((i: { name: string }) => i.name));
      if (!nextCursor) break;
      cursor = nextCursor;
    }
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => n.startsWith('Reyon ')).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `Reyon ${9991 + i}`).sort());
  });
});
