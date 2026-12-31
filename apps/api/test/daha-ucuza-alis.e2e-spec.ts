/**
 * Daha ucuza alabilirdiniz: mal girişi, o gün geçerli başka tedarikçi fiyatı ve
 * başka tedarikçiye son 30 günde ödenen fiyatla kıyaslanır; şube yetkisi.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const istDay = (daysAgo = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - daysAgo * 86_400_000));

describe('daha ucuza alabilirdiniz', () => {
  let app: INestApplication;
  let A: SignedUp;
  let kadikoyId: string;
  let depot: string;
  let kadikoyDepo: string;
  let unit: Record<string, string>;
  let category: string;
  let halk: string;
  let metro: string;
  let subeci: { token: string };

  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const get = async (q: object = {}, p?: { token: string }) => (await api(p).get('/purchasing/savings').query({ businessId: A.businessId, ...q }).expect(200)).body;
  const card = async (name: string, extra: object = {}) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: category, name, unitId: unit.kg, ...extra }).expect(201)).body.id as string;
  const buy = (supplierName: string | null, productId: string, quantity: number, unitPrice: number, daysAgo: number, warehouseId = depot) =>
    api().post('/stock/entries').send({ warehouseId, entryDate: istDay(daysAgo), supplierName, confirmPriceDeviation: true, lines: [{ productId, quantity, unitId: unit.kg, unitPrice }] }).expect(201);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Tasarruf Kafe');
    kadikoyId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    for (const m of ['STOCK', 'FINANCE']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    const depots = (await api().get('/stock/warehouses').expect(200)).body.items;
    depot = depots.find((w: any) => w.branchId === A.branchId).id;
    kadikoyDepo = depots.find((w: any) => w.branchId === kadikoyId).id;
    category = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const party = async (name: string) => (await api().post('/finance/parties').send({ businessId: A.businessId, name, isSupplier: true }).expect(201)).body.id as string;
    halk = await party('Halk Gıda');
    metro = await party('Metro');
    const roleId = (await api().post('/roles').send({ name: 'Şube stokçusu', permissions: ['STOCK_VIEW', 'STOCK_MANAGE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('tasarruf'), roleId, units: [{ branchId: kadikoyId }] }).expect(201);
    subeci = { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Şube Yetkilisi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };
  });
  afterAll(() => app.close());

  it('o gün geçerli teklif: birimi çevrilir, sonradan başlayan teklif geçmiş alışa uygulanmaz', async () => {
    const un = await card('Un');
    await buy('halk gıda', un, 10, 1200, 5);
    await buy('Halk Gıda', un, 10, 1200, 20);
    expect(await get()).toMatchObject({ compared: 0, saving: 0, items: [], unknownSupplier: 0 });
    await api().post('/purchasing/prices').send({ businessId: A.businessId, supplierId: metro, validFrom: istDay(10), lines: [{ productId: un, unitId: unit.g, unitPrice: 1 }] }).expect(201);
    // Halk Gıda'nın kendi teklifi seçenek değildir.
    await api().post('/purchasing/prices').send({ businessId: A.businessId, supplierId: halk, validFrom: istDay(10), lines: [{ productId: un, unitId: unit.kg, unitPrice: 500 }] }).expect(201);
    const w = await get();
    expect(w).toMatchObject({ range: { to: istDay() }, compared: 12_000, saving: 2_000, currency: 'TRY' });
    expect(w.items).toEqual([{ product: { id: un, name: 'Un' }, unit: 'kg', lines: 1, quantity: 10, paid: 12_000, saving: 2_000, example: { supplierName: 'Halk Gıda', day: istDay(5), cost: 1200, alternative: { supplierId: metro, supplierName: 'Metro', cost: 1000, source: 'OFFER', day: istDay(5) } } }]);
  });

  it('öbür şubenin başka tedarikçiye ödediği fiyat da seçenektir; şube yetkilisi yalnız kendi şubesinin alışını görür', async () => {
    const seker = await card('Şeker');
    await buy('Pazar', seker, 5, 800, 12, kadikoyDepo);
    await buy('Metro', seker, 10, 1000, 3);
    const merkez = await get({ branchId: A.branchId });
    expect(merkez.items.find((r: any) => r.product.id === seker)).toMatchObject({ saving: 2_000, example: { alternative: { supplierId: null, supplierName: 'Pazar', cost: 800, source: 'PURCHASE', day: istDay(12) } } });
    // Kadıköy ucuza almış; Metro'nun fiyatı ondan sonra ödendi.
    expect((await get({ branchId: kadikoyId })).items).toEqual([]);
    await buy('Bakkal', seker, 5, 1500, 1, kadikoyDepo);
    const own = (await get({}, subeci)).items;
    expect(own).toHaveLength(1);
    expect(own[0].example).toMatchObject({ supplierName: 'Bakkal', alternative: { supplierName: 'Pazar', cost: 800 } });
    expect(JSON.stringify(own)).not.toContain('Metro');
    await api(subeci).get('/purchasing/savings').query({ businessId: A.businessId, branchId: A.branchId }).expect(403);
  });

  it('arşivlenen tedarikçi ve iptal edilen giriş seçenek olmaz; tedarikçisi yazılmamış giriş sayılır', async () => {
    const tuz = await card('Tuz');
    const only = async () => (await get()).items.find((r: any) => r.product.id === tuz);
    const cheap = await buy('Ucuzcu', tuz, 1, 100, 4);
    await buy('Halk Gıda', tuz, 10, 300, 2);
    expect(await only()).toMatchObject({ saving: 2_000 });
    await api().post(`/stock/entries/${cheap.body.id}/cancel`).send({ reason: 'Yanlış yazıldı' }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await only()).toBeUndefined();
    await buy(null, tuz, 1, 50, 1);
    expect(await only()).toBeUndefined();
    expect((await get()).unknownSupplier).toBe(1);
  });

  it('geri verilen mala fazla ödenmiş sayılmaz', async () => {
    const pirinc = await card('Pirinç');
    const only = async () => (await get()).items.find((r: any) => r.product.id === pirinc);
    await buy('Metro', pirinc, 1, 1000, 6);
    const no = (n: number) => `ALS2027${String(n).padStart(9, '0')}`;
    const inv = (await api().post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: halk, documentNo: no(1), documentDate: istDay(3), stockWarehouseId: depot, lines: [{ productName: 'Pirinç', quantity: 10, unit: 'kg', unitPrice: 1500, vatRate: 1, stockProductId: pirinc, stockUnitId: unit.kg }] }).expect(201)).body;
    const ok = (id: string) => api().post(`/finance/invoices/${id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    await ok(inv.id);
    expect(await only()).toMatchObject({ quantity: 10, saving: 5_000 });
    const giveBack = async (n: number, quantity: number) => {
      const ret = (await api().post(`/finance/invoices/${inv.id}/returns`).send({ documentNo: no(n), documentDate: istDay(1), lines: [{ lineId: inv.lines[0].id, quantity }] }).expect(201)).body;
      await ok(ret.id);
    };
    // Onayı kaldırılıp fiyatı değişen iade: çıkışı eski, geri girişi yeni fiyatlıdır; mal gitmemiştir.
    const draft = (await api().post(`/finance/invoices/${inv.id}/returns`).send({ documentNo: no(9), documentDate: istDay(1), lines: [{ lineId: inv.lines[0].id, quantity: 3 }] }).expect(201)).body.id;
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    for (const [quantity, cost] of [[-3, 1500], [3, 1400]]) {
      await db.query(
        `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, unit_cost, business_date, source_type, source_id, created_by_name)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'PURCHASE_REVERSAL', $6, 0, abs($6::numeric), $7, $8, $9::date, 'INVOICE', $10, 'Deneme')`,
        [A.accountId, A.businessId, A.branchId, depot, pirinc, quantity, unit.kg, cost, istDay(1), draft],
      );
    }
    await db.end();
    expect(await only()).toMatchObject({ quantity: 10, saving: 5_000 });
    await api().delete(`/finance/invoices/${draft}`);
    await giveBack(2, 4);
    expect(await only()).toMatchObject({ quantity: 6, paid: 9_000, saving: 3_000 });
    await giveBack(3, 6);
    expect(await only()).toBeUndefined();
  });

  it('arşivlenmiş işletmenin başka para birimi hesabı durdurmaz', async () => {
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const old = (await db.query(`INSERT INTO businesses (id, account_id, name, currency, archived_at, updated_at) VALUES (gen_random_uuid(), $1, 'Eski Berlin', 'EUR', now(), now()) RETURNING id`, [A.accountId])).rows[0].id;
      await db.query(`INSERT INTO branches (id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Mitte', now())`, [A.accountId, old]);
      const all = (await api().get('/purchasing/savings').expect(200)).body;
      expect(all).toMatchObject({ currency: 'TRY', saving: (await get()).saving });
      await db.query('UPDATE businesses SET archived_at = NULL WHERE id = $1', [old]);
      await api().get('/purchasing/savings').expect(409);
      await db.query('UPDATE businesses SET archived_at = now() WHERE id = $1', [old]);
    } finally {
      await db.end();
    }
  });

  it('asistan aynı hesabı söyler', async () => {
    await api().put('/modules/AI').send({ enabled: true }).expect(200);
    const r = await get({ from: istDay(29), to: istDay() });
    const res = await api().post('/ai/ask').send({ text: 'Son 30 günde hangi ürünü daha ucuza alabilirdim?' }).expect(200);
    const a = res.body.messages.find((m: any) => m.role === 'ASSISTANT');
    const money = (n: number) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n / 100);
    expect(a.intent).toBe('purchase_savings');
    expect(r.saving).toBeGreaterThan(0);
    expect(a.content).toContain(money(r.saving));
    expect(a.table.rows.map((x: any) => x[0])).toEqual(r.items.map((i: any) => i.product.name));
    expect(a.table.rows[0][2]).toContain(r.items[0].example.alternative.supplierName);
    expect(res.body.credits).toBe(0);
  });
});
