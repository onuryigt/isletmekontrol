/**
 * Zayi neden değişti: dönemin tutarı önceki eşit dönemle kıyaslanır; fark ürüne,
 * nedene, şubeye ve miktar ile fiyata ayrılır. Maliyeti görmeyen açamaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const istDay = (daysAgo: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - daysAgo * 86_400_000));

describe('zayi neden değişti', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let depot: string;
  let kadikoyDepo: string;
  let kadikoyId: string;
  let kg: string;
  let reasons: { id: string; name: string }[];
  let category: string;
  let sorumlu: { token: string };

  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const range = { from: istDay(6), to: istDay(0) };
  const why = async (q: object = {}) => (await api().get('/stock/wastes/why').query({ businessId: A.businessId, ...range, ...q }).expect(200)).body;
  const card = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: category, name, unitId: kg }).expect(201)).body.id as string;
  const buy = (productId: string, quantity: number, unitPrice: number | null, warehouseId = depot) => api().post('/stock/entries').send({ warehouseId, entryDate: istDay(20), confirmPriceDeviation: true, lines: [{ productId, quantity, unitId: kg, unitPrice }] }).expect(201);
  const waste = async (productId: string, quantity: number, daysAgo: number, reason = 0, warehouseId = depot) => (await api().post('/stock/wastes').send({ warehouseId, wasteDate: istDay(daysAgo), lines: [{ productId, quantity, unitId: kg, reasonId: reasons[reason].id }] }).expect(201)).body.items[0].id as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Zayi Kafe');
    kadikoyId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const depots = (await api().get('/stock/warehouses').expect(200)).body.items;
    depot = depots.find((w: any) => w.branchId === A.branchId).id;
    kadikoyDepo = depots.find((w: any) => w.branchId === kadikoyId).id;
    category = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
    reasons = (await api().get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items;
    const role = (await api().get('/roles').expect(200)).body.find((r: any) => r.name === 'Vardiya Sorumlusu').id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('zayi'), roleId: role, units: [{ branchId: kadikoyId }] }).expect(201);
    sorumlu = { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Vardiya Sorumlusu', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('farkı ürüne, nedene, şubeye, miktara ve fiyata ayırır; toplam sayfadakiyle aynıdır', async () => {
    const peynir = await card('Peynir');
    const nane = await card('Nane');
    await buy(peynir, 50, 1000);
    await buy(peynir, 50, 1000, kadikoyDepo);
    await buy(nane, 10, null);
    await waste(peynir, 2, 8);
    await buy(peynir, 1, 1500);
    await waste(peynir, 3, 2);
    await waste(peynir, 1, 1, 1, kadikoyDepo);
    await waste(nane, 1, 1);
    const iptal = await waste(peynir, 9, 1);
    await api().post(`/stock/wastes/${iptal}/cancel`).send({ reason: 'Yanlış kayıt' }).expect(200);

    const w = await why();
    // 2 kg × 10 TL = 20 TL → 4 kg × 15 TL = 60 TL: 20 TL miktardan, 20 TL fiyattan.
    expect(w).toMatchObject({ ...range, previous: { from: istDay(13), to: istDay(7) }, before: { cost: 2000, count: 1 }, after: { cost: 6000, count: 3 }, diff: 4000, quantityEffect: 2000, priceEffect: 2000, unpriced: { before: 0, after: 1 } });
    expect(w.products.items).toEqual([expect.objectContaining({ key: peynir, label: 'Peynir', diff: 4000, unit: expect.objectContaining({ abbreviation: 'kg' }), before: { quantity: 2, cost: 2000, count: 1 }, after: { quantity: 4, cost: 6000, count: 2 } })]);
    expect(w.reasons.items.map((r: any) => [r.label, r.diff])).toEqual([[reasons[0].name, 2500], [reasons[1].name, 1500]]);
    expect(w.branches.items.map((b: any) => [b.key, b.diff])).toEqual([[A.branchId, 2500], [kadikoyId, 1500]]);
    expect(w.bigDay).toEqual({ day: istDay(2), cost: 4500 });
    expect((await api().get('/stock/wastes').query({ businessId: A.businessId, ...range }).expect(200)).body.total.cost).toBe(w.after.cost);
    expect(await why({ branchId: kadikoyId })).toMatchObject({ before: { cost: 0 }, diff: 1500 });
  });

  it('maliyeti görmeyen açamaz', async () => {
    await api(sorumlu).get('/stock/wastes/why').query(range).expect(403);
  });
});
