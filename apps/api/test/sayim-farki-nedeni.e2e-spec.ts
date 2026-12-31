/** Sayım farkının nedeni: önceki sayımdan bu yana hareketler, sayımdan sonra yazılan kayıt ve olası nedenler (docs/sozlesme/sayim-farki-nedeni.md). */
import type { INestApplication } from '@nestjs/common';

import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, type SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

const day = (back: number) => new Date(Date.now() + 3 * 3_600_000 - back * 86_400_000).toISOString().slice(0, 10);

describe('sayım farkının nedeni', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let cat: string, depo: string, soguk: string, neden: string;
  let unit: Record<string, string>;
  const api = (token = A.token) => as(app, token, A.accountId);
  const card = async (name: string, abbr = 'kg') => (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[abbr] }).expect(201)).body.id as string;
  const entry = async (productId: string, quantity: number, entryDate = day(0), warehouseId = depo) => (await api().post('/stock/entries').send({ warehouseId, entryDate, lines: [{ productId, quantity, unitId: unit.kg, unitPrice: 1000 }] }).expect(201)).body;
  const open = async (productId: string, quantity: number, warehouseId = depo, unitId = unit.kg) => {
    const res = (await api().post('/stock/counts').send({ warehouseIds: [warehouseId], productIds: [productId] }).expect(201)).body;
    const id = res.results[0].countId as string;
    await api().post(`/stock/counts/${id}/entries`).send({ entries: [{ productId, quantity, unitId }] }).expect(200);
    return id;
  };
  const submit = (id: string) => api().post(`/stock/counts/${id}/submit`).expect(200);
  const approve = (id: string) => api().post(`/stock/counts/${id}/approve`).send({ approveAll: true }).expect(200);
  const why = async (id: string, productId: string) => (await api().get(`/stock/counts/${id}/lines/${productId}/why`).expect(200)).body;
  const sum = (w: any) => w.groups.reduce((s: number, g: any) => s + g.quantity, w.start);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Fark Lokantası');
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    soguk = (await api().post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Oda' }).expect(201)).body.id;
    neden = (await api().get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Gıda' }).expect(201)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('hareketler önceki sayımdan başlar, toplamı beklenen miktardır; onaydan sonra da aynı kalır', async () => {
    const et = await card('Kıyma');
    await entry(et, 10);
    const ilk = await open(et, 9);
    const w0 = await why(ilk, et);
    expect(w0).toMatchObject({ since: null, start: 0, expected: 10, counted: 9, diff: -1, unexplained: -1, status: 'OPEN', history: [] });
    expect(w0.groups).toEqual([expect.objectContaining({ key: 'PURCHASE', quantity: 10, records: 1 })]);
    await submit(ilk);
    await approve(ilk);
    await entry(et, 5);
    await api().post('/stock/wastes').send({ warehouseId: depo, wasteDate: day(0), lines: [{ productId: et, quantity: 2, unitId: unit.kg, reasonId: neden }] }).expect(201);
    const son = await open(et, 11);
    await submit(son);
    const check = async () => {
      const w = await why(son, et);
      expect(w).toMatchObject({ since: { countId: ilk }, start: 9, expected: 12, counted: 11, diff: -1, unexplained: -1, history: [{ countId: ilk, counted: 9, diff: -1 }] });
      expect(w.groups.map((g: any) => [g.key, g.quantity])).toEqual([['PURCHASE', 5], ['WASTE', -2]]);
      expect(sum(w)).toBe(w.expected);
    };
    await check();
    await approve(son);
    await check();
    // Önceki sayımdan da eski tarihli kayıt o sayımda zaten sayılmıştı: bu farkı açıklamaz.
    await entry(et, 1, day(3));
    await check();
    expect((await why(ilk, et)).late).toMatchObject({ quantity: 1 });
  });

  it('gece yarısından sonra gönderilen sayım önceki iş gününe aittir', async () => {
    await db.query('UPDATE branches SET day_cutoff_hour = 4 WHERE id = $1', [A.branchId]);
    const pirinc = await card('Pirinç');
    const id = await open(pirinc, 5);
    await submit(id);
    await db.query('UPDATE stock_counts SET snapshot_at = $2 WHERE id = $1', [id, `${day(2)}T22:30:00`]);
    await entry(pirinc, 2, day(2));
    // Saat İstanbul'da 01.30, gün sonu 04.00. Sayımın kendi iş günü: önce mi geldi sonra mı bilinmez, toplama katılmaz.
    expect(await why(id, pirinc)).toMatchObject({ late: { quantity: 0 }, unexplained: 5, hints: { sameDay: [{ quantity: 2, businessDate: day(2) }] } });
    await entry(pirinc, 3, day(3));
    expect(await why(id, pirinc)).toMatchObject({ late: { quantity: 3 }, unexplained: 2 });
    await db.query('UPDATE branches SET day_cutoff_hour = NULL WHERE id = $1', [A.branchId]);
    await approve(id);
  });

  it('önceki sayımdan eski tarihli fatura gruptaki sayıyla birlikte açılan listede de çıkar', async () => {
    const seker = await card('Toz şeker');
    await entry(seker, 4);
    const ilk = await open(seker, 4);
    await submit(ilk);
    await approve(ilk);
    await entry(seker, 6, day(5));
    await entry(seker, 1);
    const son = await open(seker, 11);
    await submit(son);
    await entry(seker, 9);
    const w = await why(son, seker);
    const g = w.groups.find((x: any) => x.key === 'PURCHASE');
    expect(g).toMatchObject({ quantity: 7, records: 2, from: day(5), to: day(0) });
    const list = async (extra: object) => (await api().get('/stock/movements').query({ warehouseId: depo, productId: seker, types: g.types.join(','), from: g.from, to: g.to, ...extra }).expect(200)).body;
    expect((await list({})).count).toBe(4);
    const acilan = await list({ writtenFrom: w.since.at, writtenTo: w.at });
    expect(acilan.items.map((m: any) => m.quantity)).toEqual([1, 6]);
    await approve(son);
    await api().get('/stock/movements').query({ writtenFrom: 'dün' }).expect(400);
  });

  it('sayımdan sonra yazılan eski tarihli giriş farkı kapatır; aynı günkü yalnız sorulur', async () => {
    const un = await card('Un');
    await entry(un, 10);
    const id = await open(un, 15);
    await submit(id);
    expect(await why(id, un)).toMatchObject({ diff: 5, late: { quantity: 0, items: [] }, unexplained: 5 });
    await entry(un, 2);
    const w1 = await why(id, un);
    expect(w1).toMatchObject({ expected: 10, late: { quantity: 0 }, unexplained: 5 });
    expect(w1.hints.sameDay).toEqual([expect.objectContaining({ type: 'PURCHASE', quantity: 2 })]);
    await entry(un, 5, day(2));
    const w2 = await why(id, un);
    expect(w2).toMatchObject({ expected: 10, diff: 5, unexplained: 0, late: { quantity: 5, items: [expect.objectContaining({ quantity: 5, businessDate: day(2) })] } });
    expect(w2.hints).toMatchObject({ sameDay: [], equal: [], inTransit: [], otherWarehouses: [], unit: null });
  });

  it('farka eş giriş, başka depodaki fazla ve yanlış birim gösterilir; geri alınan giriş gösterilmez', async () => {
    const seker = await card('Şeker');
    await entry(seker, 20);
    await entry(seker, 6);
    const iptal = await entry(seker, 6);
    await api().post(`/stock/entries/${iptal.id}/cancel`).send({ reason: 'Yanlış girildi' }).expect(200);
    const id = await open(seker, 20);
    const w = await why(id, seker);
    expect(w).toMatchObject({ expected: 26, diff: -6 });
    expect(w.hints.equal).toHaveLength(1);
    expect(w.hints.equal[0]).toMatchObject({ type: 'PURCHASE', quantity: 6 });

    await entry(seker, 4, day(0), soguk);
    const diger = await open(seker, 10, soguk);
    await submit(diger);
    expect((await why(id, seker)).hints.otherWarehouses).toEqual([{ countId: diger, warehouseName: 'Soğuk Oda', countDate: day(0), diff: 6 }]);

    const tuz = await card('Tuz');
    await entry(tuz, 3);
    // 3.000 gram yerine 3.000 kilo yazılmış.
    const t = await open(tuz, 3000);
    expect((await why(t, tuz)).hints.unit).toEqual({ entered: 3000, enteredUnit: 'kg', unit: 'g' });
  });

  it('yoldaki transfer fazla çıkan malzemede gösterilir', async () => {
    const yag = await card('Yağ');
    // Aynı şubede transfer hemen teslim alınır; yolda kalması için iki şube gerekir.
    const moda = (await api().post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    const uzak = (await api().get('/stock/warehouses').expect(200)).body.items.find((x: { branchId: string }) => x.branchId === moda).id;
    await entry(yag, 8, day(0), uzak);
    await api().post('/stock/transfers').send({ sourceWarehouseId: uzak, targetWarehouseId: depo, transferDate: day(0), lines: [{ productId: yag, quantity: 8, unitId: unit.kg }] }).expect(201);
    const id = await open(yag, 8);
    const w = await why(id, yag);
    const [t] = (await api().get('/stock/transfers').expect(200)).body.items;
    expect(t.status).toBe('IN_TRANSIT');
    expect(w).toMatchObject({ expected: 0, diff: 8, hints: { inTransit: [{ transferId: t.id, documentNo: t.documentNo, quantity: 8 }] } });
  });

  it('kör sayan, sayımda olmayan ürün ve başka hesap göremez', async () => {
    const su = await card('Sirke');
    const id = await open(su, 1);
    const roleId = (await api().get('/roles').expect(200)).body.find((x: { name: string }) => x.name === 'Vardiya Sorumlusu').id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('sayan'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
    const sayan = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Kör Sayan', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    await api(sayan.body.accessToken).get(`/stock/counts/${id}`).expect(200);
    await api(sayan.body.accessToken).get(`/stock/counts/${id}/lines/${su}/why`).expect(403);
    await api(sayan.body.accessToken).get('/stock/counts/suggestions').expect(403);
    await api().get(`/stock/counts/${id}/lines/${await card('Başka')}/why`).expect(404);
    const B = await signup(app, 'Yabancı');
    await as(app, B.token, B.accountId).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await as(app, B.token, B.accountId).get(`/stock/counts/${id}/lines/${su}/why`).expect(404);
  });
});
