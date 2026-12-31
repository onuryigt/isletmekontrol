/**
 * Son gününe kadar bitmeyecek partiler: şubenin kullanım hızıyla kalacak miktar,
 * tutarı, gereken hız ve kalanı bitirebilecek şube.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const istDay = (daysAgo: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - daysAgo * 86_400_000));

describe('son gününe kadar bitmeyecek partiler', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let depot: string;
  let kadikoyDepo: string;
  let kg: string;
  let category: string;
  let mudur: { token: string };

  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const leftover = async (q: object = {}, p?: { token: string }) => (await api(p).get('/stock/lots/leftover').query({ businessId: A.businessId, ...q }).expect(200)).body;
  const card = async (name: string) => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: category, name, unitId: kg, trackLots: true }).expect(201)).body.id as string;
  const buy = (productId: string, quantity: number, lotNo: string, lastDayIn: number | null, warehouseId = depot, daysAgo = 0) =>
    api().post('/stock/entries').send({ warehouseId, entryDate: istDay(daysAgo), confirmPriceDeviation: true, lines: [{ productId, quantity, unitId: kg, unitPrice: 1000, lotNo, ...(lastDayIn === null ? {} : { expiryDate: istDay(-lastDayIn) }) }] }).expect(201);
  /** Geçmiş satış ya da zayi: yalnız hareket satırı, bakiyeye dokunmaz. */
  const moved = (productId: string, type: 'SALE' | 'WASTE', quantity: number, warehouseId = depot) =>
    db.query(
      `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name)
       SELECT gen_random_uuid(), account_id, business_id, branch_id, id, $2, $3::"StockMovementType", $4, 0, $4, $5, $6::date, $3, 'Deneme' FROM stock_warehouses WHERE id = $1`,
      [warehouseId, productId, type, -quantity, kg, istDay(3)],
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Raf Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const depots = (await api().get('/stock/warehouses').expect(200)).body.items;
    depot = depots.find((w: any) => w.branchId === A.branchId).id;
    kadikoyDepo = depots.find((w: any) => w.branchId === kadikoyId).id;
    category = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
    const role = (await api().get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü').id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('raf'), roleId: role, units: [{ branchId: kadikoyId }] }).expect(201);
    mudur = { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Müdür Kadıköy', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('satış hızıyla kalacak miktarı, tutarı ve gereken hızı verir; zayi hıza katılmaz', async () => {
    const peynir = await card('Peynir');
    await buy(peynir, 1, 'ESKI', null, depot, 40);
    await moved(peynir, 'SALE', 28);
    await moved(peynir, 'WASTE', 28);
    await buy(peynir, 10, 'P-1', 4);
    await buy(peynir, 5, 'P-2', 30);
    const r = await leftover();
    expect(r).toMatchObject({ today: istDay(0), horizonDays: 60, value: 5000, unknown: 0 });
    // Günde 1 kg, bugün dahil 5 gün: 5 kg biter, 5 kg kalır. P-2 yetişir, tarihsiz parti sayılmaz.
    expect(r.items).toEqual([expect.objectContaining({ lotNo: 'P-1', daysLeft: 4, remaining: 10, leftover: 5, value: 5000, perDay: 1, neededPerDay: 2, moveTo: null, product: expect.objectContaining({ name: 'Peynir', unit: 'kg' }), branch: { id: A.branchId, name: expect.any(String) } })]);

    // Kadıköy aynı ürünü günde 3 kg satıyor ve elinde 7 kg var: 4 günde 12 − 7 = 5 kg'ı bitirir.
    await buy(peynir, 7, 'ESKI', null, kadikoyDepo, 40);
    await moved(peynir, 'SALE', 84, kadikoyDepo);
    expect((await leftover({ branchId: A.branchId })).items[0].moveTo).toEqual({ branch: { id: kadikoyId, name: 'Kadıköy' }, quantity: 5, perDay: 3 });
    // Hazırlanan sevkiyat Kadıköy'ün boş yerini doldurur.
    const sent = (await api().post('/stock/transfers').send({ sourceWarehouseId: depot, targetWarehouseId: kadikoyDepo, transferDate: istDay(0), prepare: true, lines: [{ productId: peynir, quantity: 3, unitId: kg }] }).expect(201)).body;
    expect((await leftover({ branchId: A.branchId })).items[0].moveTo).toMatchObject({ quantity: 2 });
    await api().post(`/stock/transfers/${sent.id}/cancel`).send({ reason: 'Vazgeçildi' }).expect((x) => expect(x.status).toBeLessThan(300));
    // Kalanın çoğu başka şubeye hazırlanmışsa yalnız geri kalanı önerilir.
    const third = (await api().post('/branches').send({ businessId: A.businessId, name: 'Beşiktaş' }).expect(201)).body.id;
    const besiktas = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === third)?.id
      ?? (await api().post('/stock/warehouses').send({ branchId: third, name: 'Beşiktaş depo' }).expect(201)).body.id;
    const other = (await api().post('/stock/transfers').send({ sourceWarehouseId: depot, targetWarehouseId: besiktas, transferDate: istDay(0), prepare: true, lines: [{ productId: peynir, quantity: 4, unitId: kg }] }).expect(201)).body;
    expect((await leftover({ branchId: A.branchId })).items[0]).toMatchObject({ leftover: 5, moveTo: { quantity: 1 } });
    await api().post(`/stock/transfers/${other.id}/cancel`).send({ reason: 'Vazgeçildi' }).expect((x) => expect(x.status).toBeLessThan(300));
    // Aynı günde biten ikinci partiye, birincinin doldurduğu yer yeniden önerilmez.
    await buy(peynir, 10, 'P-3', 4);
    const two = (await leftover({ branchId: A.branchId })).items.filter((i: any) => i.daysLeft === 4);
    expect(two).toHaveLength(2);
    expect(two.map((i: any) => i.moveTo?.quantity ?? null).sort()).toEqual([5, null]);
    await db.query("UPDATE stock_lots SET remaining = 0 WHERE product_id = $1 AND lot_no = 'P-3'", [peynir]);
    // Şube müdürü öteki şubenin partisini görmez; başka hesap erişemez.
    expect((await leftover({}, mudur)).items).toEqual([]);
    expect((await as(app, B.token, B.accountId).get('/stock/lots/leftover').expect(200)).body.items).toEqual([]);
    await as(app, B.token, A.accountId).get('/stock/lots/leftover').expect((x) => expect([401, 403, 404]).toContain(x.status));
  });

  it('yeni üründe sayı uydurmaz; hiç satılmayan üründe hepsi kalır; karantinadaki parti sayılmaz', async () => {
    const yeni = await card('Yeni peynir');
    await buy(yeni, 5, 'Y-1', 3);
    expect(await leftover()).toMatchObject({ unknown: 1 });

    const duran = await card('Duran peynir');
    await buy(duran, 4, 'D-1', 6, depot, 40);
    const row = (await leftover()).items.find((i: any) => i.lotNo === 'D-1');
    expect(row).toMatchObject({ leftover: 4, perDay: 0, value: 4000 });
    await api().post(`/stock/lots/${row.id}/quarantine`).send({ reason: 'Koku var' }).expect((x) => expect(x.status).toBeLessThan(300));
    expect((await leftover()).items.map((i: any) => i.lotNo)).toEqual(['P-1']);
  });
});
