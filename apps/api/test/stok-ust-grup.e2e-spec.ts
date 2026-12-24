/**
 * Kademeli stok grubu: üst grup altındakileri kapsar (süzgeç, sayım, toplam),
 * döngü ve derinlik reddedilir, aynı anda gelen taşımalar da döngü kuramaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('kademeli stok grubu', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let unit: string;
  let depot: string;
  const g: Record<string, string> = {};
  const p: Record<string, string> = {};
  const api = (x: SignedUp = A) => as(app, x.token, x.accountId);
  const group = (name: string, parentId?: string | null, status = 201) => api().post('/stock/categories').send({ businessId: A.businessId, name, ...(parentId === undefined ? {} : { parentId }) }).expect(status);
  const move = (id: string, parentId: string | null, status = 200) => api().patch(`/stock/categories/${id}`).send({ parentId }).expect(status);
  const list = async (extra: object = {}) => (await api().get('/stock/categories').query({ businessId: A.businessId, ...extra }).expect(200)).body;
  const names = (items: { name: string }[]) => items.map((i) => i.name).sort();
  const total = (rows: { id: string }[], id: string) => rows.find((r) => r.id === id);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kademe Kafe');
    B = await signup(app, 'Komşu Kademe');
    for (const x of [A, B]) await api(x).put('/modules/STOCK').send({ enabled: true }).expect(200);
    unit = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    g.et = (await group('Et')).body.id;
    g.icecek = (await group('İçecek')).body.id;
    const card = async (name: string, categoryId: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: unit }).expect(201)).body.id as string;
    g.tavuk = (await group('Tavuk', g.et)).body.id;
    g.kanat = (await group('Kanat', g.tavuk)).body.id;
    p.kiyma = await card('Kıyma', g.et);
    p.but = await card('But', g.tavuk);
    p.kanat = await card('Acılı kanat', g.kanat);
    p.su = await card('Su', g.icecek);
    await api().post('/stock/entries').send({
      warehouseId: depot,
      lines: [[p.kiyma, 2, 50_000], [p.but, 4, 10_000], [p.kanat, 1, 7_000], [p.su, 10, 500]].map(([productId, quantity, unitPrice]) => ({ productId, quantity, unitId: unit, unitPrice })),
    }).expect(201);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('liste üst grubu ve alt grupların ürünlerini kapsayan sayıyı verir', async () => {
    const r = await list();
    expect(r.maxDepth).toBe(4);
    expect(total(r.items, g.et)).toMatchObject({ parentId: null, depth: 1, productCount: 1, totalProductCount: 3 });
    expect(total(r.items, g.tavuk)).toMatchObject({ parentId: g.et, depth: 2, productCount: 1, totalProductCount: 2 });
    expect(total(r.items, g.icecek)).toMatchObject({ parentId: null, productCount: 1, totalProductCount: 1 });
  });

  it('üst grup süzgeci altındaki bütün ürünleri getirir; toplam altları kapsar', async () => {
    const products = (await api().get('/stock/products').query({ businessId: A.businessId, categoryId: g.et }).expect(200)).body;
    expect(names(products.items)).toEqual(['Acılı kanat', 'But', 'Kıyma']);
    expect(products.total.stockValue).toBe(147_000);
    const status = (await api().get('/stock/levels').query({ businessId: A.businessId }).expect(200)).body;
    expect(total(status.categoryTotals, g.et)).toMatchObject({ name: 'Et', parentId: null, count: 3, stockValue: 147_000 });
    expect(total(status.categoryTotals, g.tavuk)).toMatchObject({ parentId: g.et, count: 2, stockValue: 47_000 });
    expect(total(status.categoryTotals, g.icecek)).toMatchObject({ count: 1, stockValue: 5_000 });
    expect((await api().get('/stock/levels').query({ businessId: A.businessId, categoryId: g.tavuk }).expect(200)).body.total.stockValue).toBe(47_000);
    const consumption = (await api().get('/stock/consumption').query({ businessId: A.businessId, categoryId: g.et }).expect(200)).body;
    expect(consumption.total.purchaseValue).toBe(147_000);
    expect(total(consumption.categoryTotals, g.et)).toMatchObject({ products: 3, purchaseValue: 147_000 });
    expect(total(consumption.categoryTotals, g.kanat)).toMatchObject({ products: 1, purchaseValue: 7_000 });
    const matrix = (await api().get('/stock/levels/matrix').query({ businessId: A.businessId, categoryId: g.et }).expect(200)).body;
    expect(matrix.rows ?? matrix.items).toHaveLength(3);
    const yearly = (await api().get('/purchasing/yearly').query({ businessId: A.businessId, categoryId: g.et }).expect(200)).body;
    expect(yearly.total.amount).toBe(147_000);
    expect(total(yearly.categoryTotals, g.et)).toMatchObject({ total: 147_000 });
    // Eski alan aynı kalır: her ürün yalnız kendi grubunda.
    expect(total(yearly.categories, g.et)).toMatchObject({ total: 100_000 });
  });

  it('üst grup seçilen sayım altındaki ürünleri de sayar', async () => {
    const r = (await api().post('/stock/counts').send({ warehouseIds: [depot], categoryIds: [g.tavuk], dryRun: true }).expect(201)).body;
    expect(r.preview[0].lineCount).toBe(2);
  });

  it('döngü, kendine bağlama, derinlik ve yabancı üst grup reddedilir', async () => {
    await move(g.et, g.et, 400);
    const loop = await move(g.et, g.kanat, 400);
    expect(loop.body).toMatchObject({ code: 'STOCK_GROUP_CYCLE' });
    const dort = (await group('Sos', g.kanat)).body.id;
    expect((await group('Beşinci', dort, 400)).body.code).toBe('STOCK_GROUP_DEPTH');
    // Altında grup olan taşınırken alt dalın derinliği de sayılır.
    expect((await move(g.et, g.icecek, 400)).body.code).toBe('STOCK_GROUP_DEPTH');
    const yabanci = (await api(B).post('/stock/categories').send({ businessId: B.businessId, name: 'Yabancı' }).expect(201)).body.id;
    await group('Kaçak', yabanci, 400);
    await move(g.icecek, yabanci, 400);
    await api(B).patch(`/stock/categories/${g.tavuk}`).send({ parentId: null }).expect(404);
    await api().post(`/stock/categories/${dort}/archive`).expect(200);
  });

  it('büyük harfle yazılmış kimlik de döngüye, derinliğe ve süzgece takılır', async () => {
    expect((await move(g.et, g.kanat.toUpperCase(), 400)).body.code).toBe('STOCK_GROUP_CYCLE');
    expect((await move(g.et.toUpperCase(), g.kanat, 400)).body.code).toBe('STOCK_GROUP_CYCLE');
    expect((await move(g.et, g.icecek.toUpperCase(), 400)).body.code).toBe('STOCK_GROUP_DEPTH');
    const products = (await api().get('/stock/products').query({ businessId: A.businessId, categoryId: g.et.toUpperCase() }).expect(200)).body;
    expect(names(products.items)).toEqual(['Acılı kanat', 'But', 'Kıyma']);
  });

  it('fiyatı bilinmeyen ürün tüketim grup toplamında eksik olarak sayılır', async () => {
    const card = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: g.kanat, name: 'Fiyatsız kanat', unitId: unit }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: depot, lines: [{ productId: card, quantity: 3, unitId: unit }] }).expect(201);
    const r = (await api().get('/stock/consumption').query({ businessId: A.businessId }).expect(200)).body;
    expect(total(r.categoryTotals, g.et)).toMatchObject({ products: 4, unpricedCount: 1, closingValue: 147_000 });
    expect(total(r.categoryTotals, g.icecek)).toMatchObject({ unpricedCount: 0 });
  });

  it('eski istek üst grubu değiştirmez; null en üste çıkarır', async () => {
    await api().patch(`/stock/categories/${g.kanat}`).send({ name: 'Kanatlar' }).expect(200);
    expect(total((await list()).items, g.kanat)).toMatchObject({ name: 'Kanatlar', parentId: g.tavuk });
    await move(g.kanat, null);
    expect(total((await list()).items, g.et)).toMatchObject({ totalProductCount: 2 });
    await move(g.kanat, g.tavuk);
  });

  it('altında açık grup olan arşivlenmez; üstü arşivde olan geri gelmez', async () => {
    const ust = (await group('Kuru')).body.id;
    const alt = (await group('Bakliyat', ust)).body.id;
    await api().post(`/stock/categories/${ust}/archive`).expect(409);
    await api().post(`/stock/categories/${alt}/archive`).expect(200);
    await api().post(`/stock/categories/${ust}/archive`).expect(200);
    await api().post(`/stock/categories/${alt}/restore`).expect(409);
    await group('Yeni', ust, 400);
    await api().post(`/stock/categories/${ust}/restore`).expect(200);
    await api().post(`/stock/categories/${alt}/restore`).expect(200);
  });

  it('aynı anda çapraz taşıma döngü kuramaz', async () => {
    for (let i = 0; i < 5; i++) {
      const [x, y] = [(await group(`X${i}`)).body.id, (await group(`Y${i}`)).body.id];
      const r = await Promise.all([api().patch(`/stock/categories/${x}`).send({ parentId: y }), api().patch(`/stock/categories/${y}`).send({ parentId: x })]);
      expect(r.map((a) => a.status).sort()).toEqual([200, 400]);
    }
  });

  it('arşivleme, altına taşıma ve altına ekleme yarışında arşivli üstün altında açık grup kalmaz', async () => {
    for (let i = 0; i < 5; i++) {
      const [ust, alt] = [(await group(`Ust${i}`)).body.id, (await group(`Alt${i}`)).body.id];
      const r = await Promise.all([
        api().post(`/stock/categories/${ust}/archive`),
        api().patch(`/stock/categories/${alt}`).send({ parentId: ust }),
        api().post('/stock/categories').send({ businessId: A.businessId, name: `Ek${i}`, parentId: ust }),
      ]);
      expect(r.every((x) => x.status < 500)).toBe(true);
    }
    expect((await db.query('SELECT 1 FROM stock_categories c JOIN stock_categories u ON u.id = c.parent_id WHERE c.account_id = $1 AND c.archived_at IS NULL AND u.archived_at IS NOT NULL', [A.accountId])).rowCount).toBe(0);
  });

  it('şube yetkisi yalnız okur, üst grubu değiştiremez', async () => {
    const kit = posKit(() => app, () => A);
    await api().post('/roles').send({ name: 'Şube stokçusu', permissions: ['STOCK_VIEW', 'STOCK_MANAGE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    const person = await kit.invite('Şube stokçusu', [{ branchId: A.branchId }], 'Şule Şube');
    const as2 = as(app, person.token, A.accountId);
    await as2.get('/stock/categories').query({ businessId: A.businessId }).expect(200);
    await as2.patch(`/stock/categories/${g.tavuk}`).send({ parentId: null }).expect(403);
  });

  it('veritabanı başka hesabın ya da kendisinin üst grup olmasını kabul etmez', async () => {
    const yabanci = (await db.query(`SELECT id FROM stock_categories WHERE account_id = $1 LIMIT 1`, [B.accountId])).rows[0].id;
    await expect(db.query('UPDATE stock_categories SET parent_id = $1 WHERE id = $2', [yabanci, g.et])).rejects.toThrow(/parent/);
    await expect(db.query('UPDATE stock_categories SET parent_id = id WHERE id = $1', [g.et])).rejects.toThrow(/parent/);
  });

  it('iç içe grupları olan işletme veritabanından silinebilir', async () => {
    await db.query('BEGIN');
    try {
      await db.query('DELETE FROM businesses WHERE id = $1', [A.businessId]);
      expect((await db.query('SELECT 1 FROM stock_categories WHERE business_id = $1', [A.businessId])).rowCount).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
