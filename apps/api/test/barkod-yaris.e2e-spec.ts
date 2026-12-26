/**
 * Aynı ürünün barkodları iki ekrandan aynı anda kaydedilir: liste tam olarak
 * yazılır, ikisi de yanıt alır, son kaydeden geçerlidir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(120_000);

describe('aynı anda kaydedilen barkodlar', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let holder: Client;
  const { race } = raceKit(() => db, () => holder);
  const api = () => as(app, A.token, A.accountId);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Barkod Market');
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await Promise.all([db.connect(), holder.connect()]);
  });

  afterAll(async () => {
    await Promise.all([db?.end(), holder?.end()]);
    await app?.close();
  });

  const kept = async (table: string, column: string, id: string) =>
    (await db.query(`SELECT barcode FROM ${table} WHERE ${column} = $1 ORDER BY created_at, barcode`, [id])).rows.map((r) => r.barcode);

  it('stok ürünü', async () => {
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    const { businessId } = A;
    const [unit] = (await api().get('/stock/units').expect(200)).body.items;
    const categoryId = (await api().post('/stock/categories').send({ businessId, name: 'Kuru' }).expect(201)).body.id;
    const id = (await api().post('/stock/products').send({ businessId, categoryId, name: 'Un', unitId: unit.id, barcodes: ['9001'] }).expect(201)).body.id;
    const save = (...barcodes: string[]) => () => api().patch(`/stock/products/${id}`).send({ barcodes });
    const lock = { sql: 'SELECT 1 FROM stock_product_barcodes WHERE product_id = $1 FOR UPDATE', params: [id] };
    expect(codes(await race(lock, save('9002', '9001'), save('9001', '9003')))).toEqual([200, 200]);
    expect(await kept('stock_product_barcodes', 'product_id', id)).toEqual(['9001', '9003']);
  });

  it('menü ürünü', async () => {
    await api().put('/modules/POS').send({ enabled: true }).expect(200);
    const { businessId } = A;
    const menuCategoryId = (await api().post('/pos/menu/categories').send({ businessId, name: 'Reyon' }).expect(201)).body.id;
    const id = (await api().post('/pos/menu/items').send({ businessId, menuCategoryId, name: 'Çay', price: 1_000, barcodes: ['8001'] }).expect(201)).body.id;
    const save = (...barcodes: string[]) => () => api().patch(`/pos/menu/items/${id}`).send({ barcodes });
    const lock = { sql: 'SELECT 1 FROM pos_menu_item_barcodes WHERE item_id = $1 FOR UPDATE', params: [id] };
    expect(codes(await race(lock, save('8002', '8001'), save('8001', '8003')))).toEqual([200, 200]);
    expect(await kept('pos_menu_item_barcodes', 'item_id', id)).toEqual(['8001', '8003']);
  });
});
