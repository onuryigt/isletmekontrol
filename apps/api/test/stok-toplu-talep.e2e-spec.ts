/** Seçili stok kartları tek işlemde talebe açılır ya da kapanır: hepsi ya da hiçbiri. */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('stok kartlarında toplu talep izni', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let other: string;
  let ids: string[];
  let foreign: string;
  let otherCard: string;
  let person: SignedUp;
  const api = (x: SignedUp = A) => as(app, x.token, x.accountId);
  const bulk = (body: object, status = 200, x: SignedUp = A) => api(x).post('/stock/products/bulk-requestable').send(body).expect(status);
  const open = async () => (await db.query('SELECT id FROM stock_products WHERE account_id = $1 AND requestable ORDER BY id', [A.accountId])).rows.map((r) => r.id);
  const cards = async (x: SignedUp, businessId: string, names: string[]) => {
    const unitId = (await api(x).get('/stock/units').expect(200)).body.items[0].id;
    const categoryId = (await api(x).post('/stock/categories').send({ businessId, name: 'Genel' }).expect(201)).body.id;
    const out: string[] = [];
    for (const name of names) out.push((await api(x).post('/stock/products').send({ businessId, categoryId, name, unitId }).expect(201)).body.id);
    return out;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Toplu Kart Kafe');
    B = await signup(app, 'Komşu Toplu');
    for (const x of [A, B]) await api(x).put('/modules/STOCK').send({ enabled: true }).expect(200);
    other = (await api().post('/businesses').send({ name: 'İkinci işletme' }).expect(201)).body.id;
    ids = (await cards(A, A.businessId, ['Un', 'Şeker', 'Tuz'])).sort();
    [otherCard] = await cards(A, other, ['Kahve']);
    [foreign] = await cards(B, B.businessId, ['Yabancı un']);
    await api().post('/roles').send({ name: 'İşletme stokçusu', permissions: ['STOCK_VIEW', 'STOCK_MANAGE'].map((permission) => ({ permission, scope: 'BUSINESS' })) }).expect(201);
    const p = await posKit(() => app, () => A).invite('İşletme stokçusu', [{ businessId: A.businessId }], 'İnci İşletme');
    person = { ...A, token: p.token };
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('seçilenler açılır, zaten açık olan sayılmaz, işlem kaydı düşer', async () => {
    expect((await bulk({ ids: ids.slice(0, 2), requestable: true })).body).toEqual({ requestable: true, selected: 2, changed: 2 });
    expect(await open()).toEqual(ids.slice(0, 2));
    expect((await bulk({ ids, requestable: true })).body).toEqual({ requestable: true, selected: 3, changed: 1 });
    const log = (await db.query(`SELECT entity_id, meta FROM audit_logs WHERE account_id = $1 AND action = 'stock.product_updated'`, [A.accountId])).rows;
    expect(log.map((l) => l.entity_id).sort()).toEqual(ids);
    expect(log[0].meta).toMatchObject({ bulk: true, changed: { requestable: [false, true] } });
    expect((await bulk({ ids: ids.slice(0, 2), requestable: false })).body.changed).toBe(2);
    expect(await open()).toEqual(ids.slice(2));
  });

  it('listede tek yetkisiz, yabancı, bulunmayan ya da arşivli kart varsa hiçbiri değişmez', async () => {
    const before = await open();
    await bulk({ ids: [...ids, otherCard], requestable: true }, 403, person);
    await bulk({ ids: [...ids, foreign], requestable: true }, 404);
    await bulk({ ids: [...ids, randomUUID()], requestable: true }, 404);
    const { name } = (await api().post(`/stock/products/${ids[1]}/archive`).expect(200)).body;
    expect((await bulk({ ids, requestable: true }, 409)).body.message).toContain(name);
    await api().post(`/stock/products/${ids[1]}/restore`).expect(200);
    expect(await open()).toEqual(before);
    // Yetkili olduğu kartlar ve iki işletmeyi de yöneten kişi.
    await bulk({ ids, requestable: true }, 200, person);
    expect((await bulk({ ids: [otherCard, ...ids], requestable: false })).body).toMatchObject({ selected: 4, changed: 3 });
  });

  it('boş, yinelenen ve sınırı aşan seçim reddedilir; yönetme yetkisi olmayan kullanamaz', async () => {
    await bulk({ ids: [], requestable: true }, 400);
    await bulk({ ids: [ids[0], ids[0]], requestable: true }, 400);
    await bulk({ ids: Array.from({ length: 1001 }, () => randomUUID()), requestable: true }, 400);
    await bulk({ ids }, 400);
    await api().post('/roles').send({ name: 'Okur', permissions: [{ permission: 'STOCK_VIEW', scope: 'BUSINESS' }] }).expect(201);
    const reader = await posKit(() => app, () => A).invite('Okur', [{ businessId: A.businessId }], 'Oya Okur');
    await bulk({ ids, requestable: true }, 403, { ...A, token: reader.token });
    expect((await api().get('/stock/products').query({ businessId: A.businessId }).expect(200)).body.bulkMax).toBe(1000);
  });

  it('aynı anda açma ve kapama birbirini beklemede kilitlemez', async () => {
    const r = await Promise.all([true, false, true, false].map((requestable, i) => api().post('/stock/products/bulk-requestable').send({ ids: i % 2 ? ids : [...ids].reverse(), requestable })));
    expect(r.map((x) => x.status)).toEqual([200, 200, 200, 200]);
    expect([0, 3]).toContain((await open()).length);
  });
});
