/**
 * Stok değeri neden değişti: fark alış, satış dışı çıkış, transfer ve alış
 * fiyatının değişmesine ayrılır; bugünkü toplam stok durumundakiyle aynıdır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const istDay = (daysAgo: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - daysAgo * 86_400_000));

describe('stok değeri neden değişti', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let kadikoyId: string;
  let depot: string;
  let kadikoyDepo: string;
  let kg: string;
  let category: string;
  let mudur: { token: string };

  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const why = async (q: object = {}, p?: { token: string }) => (await api(p).get('/stock/levels/value-why').query({ businessId: A.businessId, ...q }).expect(200)).body;
  const card = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: category, name, unitId: kg }).expect(201)).body.id as string;
  const buy = (productId: string, quantity: number, unitPrice: number | null, daysAgo: number, warehouseId = depot) => api().post('/stock/entries').send({ warehouseId, entryDate: istDay(daysAgo), confirmPriceDeviation: true, lines: [{ productId, quantity, unitId: kg, unitPrice }] }).expect(201);
  const effects = (w: any) => Object.fromEntries(w.effects.map((e: any) => [e.key, e.effect]));

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Değer Kafe');
    kadikoyId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const depots = (await api().get('/stock/warehouses').expect(200)).body.items;
    depot = depots.find((w: any) => w.branchId === A.branchId).id;
    kadikoyDepo = depots.find((w: any) => w.branchId === kadikoyId).id;
    category = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const role = (await api().get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü').id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('deger'), roleId: role, units: [{ branchId: kadikoyId }] }).expect(201);
    mudur = { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Müdür Kadıköy', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('zam ile alışı ayırır; toplam, sayfadaki stok değerine eşittir', async () => {
    const un = await card('Un');
    await buy(un, 10, 1000, 40);
    await buy(un, 20, 1500, 5);
    await api().post('/stock/adjustments').send({ warehouseId: depot, productId: un, newQuantity: 28, reasonCode: 'COUNT_DIFF' }).expect(200);
    const w = await why();
    expect(w).toMatchObject({ days: 30, from: istDay(30), to: istDay(0), before: 10_000, after: 42_000, diff: 32_000, unpriced: 0 });
    expect(effects(w)).toEqual({ purchase: 30_000, adjustment: -3_000, price: 5_000 });
    expect(w.products.items).toEqual([expect.objectContaining({ productName: 'Un', unit: expect.objectContaining({ abbreviation: 'kg' }), displayUnit: null, cause: 'purchase', before: { quantity: 10, cost: 1000, value: 10_000 }, after: { quantity: 28, cost: 1500, value: 42_000 } })]);
    expect((await api().get('/stock/levels').query({ businessId: A.businessId }).expect(200)).body.total.stockValue).toBe(w.after);
    // 90 gün önce hiç mal yoktu: eski fiyatın bilinmemesi alışı gizlemez.
    expect(effects(await why({ days: 90 }))).toEqual({ purchase: 45_000, adjustment: -3_000 });
    await api().get('/stock/levels/value-why').query({ businessId: A.businessId, days: 12 }).expect(400);
  });

  it('şubeler arası transfer toplamda görünmez, şubede görünür; biten ürün "sıfırları gizle" ile kaybolmaz', async () => {
    const seker = await card('Şeker');
    await buy(seker, 10, 2000, 20);
    const move = (warehouseId: string, type: string, quantity: number, balance: number) =>
      db.query(
        `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, unit_cost, business_date, source_type, created_by_name)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::"StockMovementType", $7, $8, abs($7::numeric), $9, 2000, $10::date, 'TRANSFER', 'Deneme')`,
        [A.accountId, A.businessId, warehouseId === depot ? A.branchId : kadikoyId, warehouseId, seker, type, quantity, balance, kg, istDay(2)],
      );
    await move(depot, 'TRANSFER_OUT', -10, 0);
    await move(kadikoyDepo, 'TRANSFER_IN', 10, 10);
    await db.query(`UPDATE stock_levels SET quantity = 0 WHERE warehouse_id = $1 AND product_id = $2`, [depot, seker]);
    await db.query(`INSERT INTO stock_levels (id, account_id, warehouse_id, product_id, quantity, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 10, now()) ON CONFLICT (warehouse_id, product_id) DO UPDATE SET quantity = 10`, [A.accountId, kadikoyDepo, seker]);
    expect(effects(await why({ days: 7, q: 'Şeker' }))).toEqual({});
    expect(effects(await why({ days: 7, q: 'Şeker', branchId: A.branchId, hideZero: true }))).toEqual({ transfer: -20_000 });
    // Şube müdürü yalnız kendi şubesini görür.
    expect(await why({ days: 7 }, mudur)).toMatchObject({ before: 0, after: 20_000, effects: [{ key: 'transfer', effect: 20_000, products: 1 }] });
    await api(mudur).get('/stock/levels/value-why').query({ businessId: A.businessId, branchId: A.branchId }).expect((r) => expect([403, 404]).toContain(r.status));
  });

  /** Fiyatı geçmişe yazılmayan hareket (açılış, parçalama). */
  const direct = async (productId: string, type: string, quantity: number, unitCost: number, daysAgo: number) => {
    await db.query(
      `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, unit_cost, business_date, source_type, created_by_name, created_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::"StockMovementType", $7, $7, $7, $8, $9, $10::date, 'DENEME', 'Deneme', now() - make_interval(days => $11))`,
      [A.accountId, A.businessId, A.branchId, depot, productId, type, quantity, kg, unitCost, istDay(daysAgo), daysAgo],
    );
    await db.query(`INSERT INTO stock_levels (id, account_id, warehouse_id, product_id, quantity, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, now()) ON CONFLICT (warehouse_id, product_id) DO UPDATE SET quantity = stock_levels.quantity + $4`, [A.accountId, depot, productId, quantity]);
    if (unitCost) await db.query(`UPDATE stock_products SET last_cost = $2, last_cost_at = $3::date WHERE id = $1`, [productId, unitCost, istDay(daysAgo)]);
  };

  it('yanlış fiyatla girilip iptal edilen alış eski fiyat sayılmaz', async () => {
    const nohut = await card('Nohut');
    await direct(nohut, 'OPENING', 10, 1000, 60);
    const wrong = (await buy(nohut, 5, 90_000, 40)).body.id;
    await api().post(`/stock/entries/${wrong}/cancel`).send({ reason: 'Yanlış fiyat' }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await why({ q: 'Nohut' })).toMatchObject({ before: 10_000, after: 10_000, effects: [] });
  });

  it('iptal edilen alış sürerken yapılan satış da o yanlış fiyatı geri getirmez', async () => {
    const fasulye = await card('Fasulye');
    await direct(fasulye, 'OPENING', 10, 1000, 60);
    const wrong = (await buy(fasulye, 5, 90_000, 40)).body.id;
    await db.query("UPDATE stock_cost_records SET created_at = now() - interval '40 days' WHERE product_id = $1", [fasulye]);
    await direct(fasulye, 'SALE', -2, 90_000, 39);
    await api().post(`/stock/entries/${wrong}/cancel`).send({ reason: 'Yanlış fiyat' }).expect((r) => expect(r.status).toBeLessThan(300));
    await db.query('UPDATE stock_products SET last_cost = 1000 WHERE id = $1', [fasulye]);
    expect(await why({ q: 'Fasulye' })).toMatchObject({ before: 8_000, after: 8_000, effects: [] });
  });

  it('aynı gün alıştan sonra parçalama varsa günün fiyatı sonuncusudur', async () => {
    const but = await card('But');
    await buy(but, 10, 1000, 40);
    await db.query("UPDATE stock_cost_records SET created_at = now() - interval '41 days' WHERE product_id = $1", [but]);
    await direct(but, 'PRODUCTION_OUTPUT', 10, 1500, 40);
    expect(await why({ q: 'But' })).toMatchObject({ before: 30_000, after: 30_000, effects: [] });
  });

  it('kartın eski fiyatı kıyas gününden sonra başladıysa o günün kendi fiyatı alınır', async () => {
    const mercimek = await card('Mercimek');
    await direct(mercimek, 'OPENING', 10, 500, 60);
    await direct(mercimek, 'PRODUCTION_OUTPUT', 10, 900, 20);
    await buy(mercimek, 10, 1000, 5);
    expect(await why({ q: 'Mercimek' })).toMatchObject({ before: 5_000, after: 30_000 });
  });

  it('parçalamada pay verilmeyen parçanın eski fiyatı 0 görünmez', async () => {
    const kemik = await card('Kemik');
    await buy(kemik, 10, 500, 50);
    await direct(kemik, 'PRODUCTION_OUTPUT', 10, 0, 40);
    expect(await why({ q: 'Kemik' })).toMatchObject({ before: 10_000, after: 10_000, effects: [] });
  });

  it('fiyatı sonradan girilen mal "alış" değil "fiyatı bilinmiyordu" diye yazılır', async () => {
    const tuz = await card('Tuz');
    await buy(tuz, 5, null, 40);
    expect(await why({ q: 'Tuz' })).toMatchObject({ diff: 0, effects: [], unpriced: 1 });
    await buy(tuz, 5, 400, 1);
    const w = await why({ q: 'Tuz' });
    expect(w).toMatchObject({ before: 0, after: 4000, effects: [{ key: 'costGap', effect: 4000, products: 1 }] });
  });
});
