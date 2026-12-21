/**
 * Kardo üstünlük turu (stok): parti (lot) ve son kullanma takibi, parti geri çağırma.
 *
 * Parti takipli üründe giriş partiye yazılır; çıkışlar en yakın son kullanma
 * tarihli partiden düşer; iptaller miktarı çıktığı partiye geri koyar; transfer
 * partileri hedef depoda aynı numarayla açar. Geri çağrılan parti otomatik
 * çıkışlarda atlanır; kapanış dört gözle yapılır ve kalan miktar zayi yazılır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

describe('stok partileri ve geri çağırma', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: { token: string };
  let merkez: string;
  let soguk: string;
  let sut: string;
  let seker: string;
  let unit: Record<string, string>;
  let reasonId: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const lots = async (q: object = {}) => (await api(A).get('/stock/lots').query({ state: 'ALL', ...q }).expect(200)).body;
  const lotOf = async (warehouseId: string, lotNo: string) => (await lots({ warehouseId, productId: sut })).items.find((l: any) => l.lotNo === lotNo);
  const level = async (warehouseId: string, productId: string) => {
    const r = await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId]);
    return r.rows[0]?.q ?? 0;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Parti Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('parti'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'İkinci Yetkili', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    manager = { token: acc.body.accessToken };

    const units = await api(A).get('/stock/units').expect(200);
    unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = await api(A).get('/stock/warehouses').expect(200);
    merkez = whs.body.items.find((w: any) => w.isSales).id;
    soguk = (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Oda' }).expect(201)).body.id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
    const created = await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Süt', unitId: unit.lt, trackLots: true }).expect(201);
    sut = created.body.id;
    expect(created.body.trackLots).toBe(true);
    seker = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Şeker', unitId: unit.kg }).expect(201)).body.id;
    const reasons = await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200);
    reasonId = reasons.body.items[0].id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('giriş partiye yazılır; parti numarası sadeleşir; aynı parti farklı tarihle reddedilir', async () => {
    await api(A)
      .post('/stock/entries')
      .send({ warehouseId: merkez, lines: [{ productId: sut, quantity: 10, unitId: unit.lt, lotNo: ' a-1 ', expiryDate: istDay(-3) }, { productId: sut, quantity: 5, unitId: unit.lt, lotNo: 'B-2', expiryDate: istDay(-30) }] })
      .expect(201);
    const res = await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: sut, quantity: 1, unitId: unit.lt, lotNo: 'A-1', expiryDate: istDay(-10) }] }).expect(400);
    expect(res.body.message).toContain('A-1');
    const a1 = await lotOf(merkez, 'A-1');
    expect(a1).toMatchObject({ remaining: 10, received: 10, expiryDate: istDay(-3), expiryState: 'SOON', daysLeft: 3 });
    expect((await lotOf(merkez, 'B-2')).expiryState).toBe('OK');
    // Parti takipsiz ürün partiye yazılmaz.
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: seker, quantity: 2, unitId: unit.kg, lotNo: 'X' }] }).expect(201);
    expect((await lots({ productId: seker })).items).toHaveLength(0);
    const summary = (await api(A).get('/stock/lots').expect(200)).body.summary;
    expect(summary).toMatchObject({ active: 2, soon: 1, expired: 0, recalled: 0 });
  });

  it('partisiz gelen giriş otomatik parti alır; takip açılmadan önceki miktar partisiz görünür', async () => {
    const other = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: (await api(A).get('/stock/categories').query({ businessId: A.businessId })).body.items[0].id, name: 'Krema', unitId: unit.lt }).expect(201)).body.id;
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: other, quantity: 4, unitId: unit.lt }] }).expect(201);
    await api(A).patch(`/stock/products/${other}`).send({ trackLots: true }).expect(200);
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: other, quantity: 1, unitId: unit.lt }] }).expect(201);
    const body = await lots({ productId: other });
    expect(body.items).toHaveLength(1);
    expect(body.items[0].lotNo).toMatch(/^G\d{8}-1$/);
    expect(body.untracked).toEqual([expect.objectContaining({ productId: other, warehouseId: merkez, quantity: 4 })]);
  });

  it('çıkış en yakın son kullanma tarihli partiden düşer; seçilen partiden düşülebilir; iptal partiye geri koyar', async () => {
    const w1 = await api(A).post('/stock/wastes').send({ warehouseId: merkez, lines: [{ productId: sut, quantity: 4, unitId: unit.lt, reasonId }] }).expect(201);
    expect((await lotOf(merkez, 'A-1')).remaining).toBe(6);
    expect((await lotOf(merkez, 'B-2')).remaining).toBe(5);
    const b2 = await lotOf(merkez, 'B-2');
    await api(A).post('/stock/wastes').send({ warehouseId: merkez, lines: [{ productId: sut, quantity: 2, unitId: unit.lt, reasonId, lotId: b2.id }] }).expect(201);
    expect((await lotOf(merkez, 'B-2')).remaining).toBe(3);
    await api(A).post(`/stock/wastes/${w1.body.items[0].id}/cancel`).send({ reason: 'Yanlış kayıt' }).expect(200);
    expect((await lotOf(merkez, 'A-1')).remaining).toBe(10);
    // Başka depodaki parti seçilemez.
    await api(A).post('/stock/wastes').send({ warehouseId: soguk, lines: [{ productId: sut, quantity: 1, unitId: unit.lt, reasonId, lotId: b2.id }], force: true }).expect(400);
    const detail = await api(A).get(`/stock/lots/${b2.id}`).expect(200);
    expect(detail.body.history.map((h: any) => h.quantity)).toEqual([-2, 5]);
    expect(detail.body.history[0].balanceAfter).toBe(3);
  });

  it('transfer partileri hedef depoda aynı numara ve tarihle açar', async () => {
    await api(A).post('/stock/transfers').send({ sourceWarehouseId: merkez, targetWarehouseId: soguk, receiveNow: true, lines: [{ productId: sut, quantity: 12, unitId: unit.lt }] }).expect(201);
    expect((await lotOf(merkez, 'A-1')).remaining).toBe(0);
    expect((await lotOf(merkez, 'B-2')).remaining).toBe(1);
    const a1 = await lotOf(soguk, 'A-1');
    expect(a1).toMatchObject({ remaining: 10, transferred: true, expiryDate: istDay(-3) });
    expect((await lotOf(soguk, 'B-2')).remaining).toBe(2);
    expect(await level(soguk, sut)).toBe(12);
    const src = await api(A).get(`/stock/lots/${(await lotOf(merkez, 'A-1')).id}`).expect(200);
    expect(src.body.transfers).toEqual([expect.objectContaining({ id: a1.id, received: 10 })]);
  });

  it('geri çağırma bütün kopyaları kapsar, otomatik çıkışta atlanır ve dört gözle kapanır', async () => {
    await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'Z-9', source: 'SUPPLIER', reason: 'Tedarikçi uyardı' }).expect(400);
    const opened = await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'a-1', source: 'SUPPLIER', reason: 'Tedarikçi kalite uyarısı' }).expect(201);
    const recallId = opened.body.recall.id;
    expect(opened.body.lots).toHaveLength(2);
    expect(opened.body.remaining).toBe(10);
    expect(opened.body.recall).toMatchObject({ status: 'OPEN', lotNo: 'A-1', sourceLabel: 'Tedarikçi bildirimi', canClose: false, openedByMe: true });
    const dup = await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'A-1', source: 'INTERNAL', reason: 'Yine' }).expect(409);
    expect(dup.body.code).toBe('RECALL_EXISTS');
    expect((await api(A).get('/stock/lots').query({ state: 'RECALLED' }).expect(200)).body.items).toHaveLength(2);

    // Otomatik çıkış geri çağrılan partiyi atlar.
    await api(A).post('/stock/wastes').send({ warehouseId: soguk, lines: [{ productId: sut, quantity: 1, unitId: unit.lt, reasonId }] }).expect(201);
    expect((await lotOf(soguk, 'A-1')).remaining).toBe(10);
    expect((await lotOf(soguk, 'B-2')).remaining).toBe(1);

    // Açan kişi kapatamaz.
    const self = await api(A).post(`/stock/recalls/${recallId}/close`).send({ disposition: 'WASTED' }).expect(409);
    expect(self.body.code).toBe('FOUR_EYES');
    // Başka hesap göremez.
    await api(B, B).get(`/stock/recalls/${recallId}`).expect(404);

    const view = await api(manager).get(`/stock/recalls/${recallId}`).expect(200);
    expect(view.body.recall.canClose).toBe(true);
    const closed = await api(manager).post(`/stock/recalls/${recallId}/close`).send({ disposition: 'WASTED', note: 'İmha edildi' }).expect(201);
    expect(closed.body.recall).toMatchObject({ status: 'CLOSED', disposition: 'WASTED', disposedQuantity: 10, closedByName: 'İkinci Yetkili' });
    expect((await lotOf(soguk, 'A-1'))).toMatchObject({ remaining: 0, recalled: false });
    expect(await level(soguk, sut)).toBe(1);
    const wastes = await api(A).get('/stock/wastes').query({ warehouseId: soguk, productId: sut }).expect(200);
    expect(wastes.body.items.some((w: any) => Number(w.quantity) === 10)).toBe(true);
    await api(manager).post(`/stock/recalls/${recallId}/close`).send({ disposition: 'RELEASED' }).expect(409);
    const list = await api(A).get('/stock/recalls').query({ status: 'CLOSED' }).expect(200);
    expect(list.body.items.map((r: any) => r.id)).toContain(recallId);
  });

  it('başka hesabın partileri görünmez', async () => {
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    expect((await api(B, B).get('/stock/lots').query({ state: 'ALL' }).expect(200)).body.items).toHaveLength(0);
    const id = (await lotOf(merkez, 'B-2')).id;
    await api(B, B).get(`/stock/lots/${id}`).expect(404);
  });
});
