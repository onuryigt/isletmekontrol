/**
 * s-stok: parti engeli eşitlemesinin tetikleyicileri.
 * - Kasadan satış düşümü kullanılabilir partiyi bitirince ürün "tükendi" olur.
 * - Son kullanma engeli şubenin saat dilimindeki güne göre hesaplanır; gün
 *   dönümünde zamanlayıcı (LotExpiryScheduler) engeli kendiliğinden koyar/kaldırır.
 * - Aynı satış anahtarlı seçenek başka bir menü reçetesinde engelsiz malzemeyle
 *   tanımlıysa kapanmaz; bütün tanımları engelliyse kapanır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { LotExpiryScheduler } from '../src/stock/stock-lot-expiry.scheduler';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const dayIn = (timeZone: string, offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * 86_400_000));

describe('parti engeli: satış düşümü, saat dilimli son kullanma, ortak seçenek', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  let depo: string;
  let cat: string;
  let unit: Record<string, string>;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);

  const marks = async () => (await api(A).get('/pos/branch-stock-outs/board').query({ branchId: A.branchId }).expect(200)).body.marks as any[];
  const lotId = async (productId: string, lotNo: string) => (await api(A).get('/stock/lots').query({ state: 'ALL', warehouseId: depo, productId }).expect(200)).body.items.find((l: any) => l.lotNo === lotNo).id;
  const quarantine = async (productId: string, lotNo: string) => api(A).post(`/stock/lots/${await lotId(productId, lotNo)}/quarantine`).send({ reason: 'Ambalaj şüpheli' }).expect(200);
  const product = async (name: string, u = 'lt') => (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[u], trackLots: true }).expect(201)).body.id as string;
  const menuItem = async (name: string) => {
    const id = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price: 9_000, taxRateBp: 1000 }).expect(201)).body.id as string;
    const key = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === id).productKey as string;
    return { id, key };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Parti Kafe');
    for (const m of ['POS', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Kasa Kişi');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    unit = Object.fromEntries((await api(A).get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    depo = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Süt ürünleri' }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '2580');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kasadan satış kullanılabilir partiyi bitirince ürün parti engeliyle kapanır', async () => {
    const sut = await product('Süt');
    const latte = await menuItem('Latte');
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: latte.key, name: 'Latte', lines: [{ productId: sut, quantity: 0.5, unitId: unit.lt }] }).expect(201);
    await api(A)
      .post('/stock/entries')
      .send({ warehouseId: depo, lines: [{ productId: sut, quantity: 1, unitId: unit.lt, lotNo: 'S1', expiryDate: dayIn('Europe/Istanbul', 20) }, { productId: sut, quantity: 2, unitId: unit.lt, lotNo: 'S2', expiryDate: dayIn('Europe/Istanbul', 30) }] })
      .expect(201);
    await quarantine(sut, 'S2');
    expect((await marks()).find((m) => m.menuItemId === latte.id)).toBeUndefined();

    let t = (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: latte.id })).ticket;
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: latte.id })).ticket;
    await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: 20_000 });

    const lvl = (await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, sut])).rows[0].q;
    expect(lvl).toBe(2);
    expect((await marks()).find((m) => m.menuItemId === latte.id)).toMatchObject({ reason: 'LOT_BLOCKED' });
  });

  it('son kullanma engeli şubenin saat dilimindeki güne göre; zamanlayıcı gün dönümünde eşitler', async () => {
    const krema = await product('Krema');
    const pasta = await menuItem('Kremalı pasta');
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: pasta.key, name: 'Kremalı pasta', lines: [{ productId: krema, quantity: 0.1, unitId: unit.lt }] }).expect(201);
    const mark = async () => (await marks()).find((m) => m.menuItemId === pasta.id);
    // UTC+14'te dün olan gün, UTC-11'de bugün ya da yarındır: yalnız ilk şubede geçmiştir.
    await db.query(`UPDATE branches SET timezone = 'Pacific/Kiritimati' WHERE id = $1`, [A.branchId]);
    await api(A).post('/stock/entries').send({ warehouseId: depo, lines: [{ productId: krema, quantity: 1, unitId: unit.lt, lotNo: 'K1', expiryDate: dayIn('Pacific/Kiritimati', -1) }] }).expect(201);
    expect(await mark()).toMatchObject({ reason: 'LOT_BLOCKED' });

    const scheduler = app.get(LotExpiryScheduler);
    await db.query(`UPDATE branches SET timezone = 'Pacific/Pago_Pago' WHERE id = $1`, [A.branchId]);
    expect(await scheduler.syncAccount(A.accountId)).toEqual([A.branchId]);
    expect(await mark()).toBeUndefined();

    // Hesap aday listesine girer (son günlerde tarihi dolan parti) ve toplu çalıştırma engeli geri koyar.
    await db.query(`UPDATE branches SET timezone = 'Pacific/Kiritimati' WHERE id = $1`, [A.branchId]);
    expect(await scheduler.runAll()).toBeGreaterThanOrEqual(1);
    expect(await mark()).toMatchObject({ reason: 'LOT_BLOCKED' });
    await db.query(`UPDATE branches SET timezone = NULL WHERE id = $1`, [A.branchId]);
    await scheduler.syncAccount(A.accountId);
  });

  it('aynı satış anahtarlı seçenek yalnız bütün reçete tanımları engelliyken kapanır', async () => {
    const yulaf = await product('Yulaf sütü');
    const badem = await product('Badem sütü');
    await api(A)
      .post('/stock/entries')
      .send({ warehouseId: depo, lines: [{ productId: yulaf, quantity: 2, unitId: unit.lt, lotNo: 'Y1', expiryDate: dayIn('Europe/Istanbul', 30) }, { productId: badem, quantity: 2, unitId: unit.lt, lotNo: 'B1', expiryDate: dayIn('Europe/Istanbul', 30) }] })
      .expect(201);
    const g = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Bitkisel süt', options: [{ name: 'Bitkisel' }] }).expect(201)).body.id;
    const opt = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((x: any) => x.id === g).options[0];
    const flat = await menuItem('Flat white');
    const mocha = await menuItem('Mocha');
    const recipe = (key: string, name: string, productId: string) =>
      api(A)
        .post('/stock/recipes')
        .send({ businessId: A.businessId, kind: 'MENU', productKey: key, name, lines: [], groups: [{ name: 'Süt', required: false, options: [{ name: 'Bitkisel', saleKey: opt.saleKey, lines: [{ productId, quantity: 0.2, unitId: unit.lt }] }] }] })
        .expect(201);
    await recipe(flat.key, 'Flat white', yulaf);
    await recipe(mocha.key, 'Mocha', badem);
    const optMark = async () => (await marks()).find((m) => m.optionId === opt.id);

    // Yulaf engelli ama Mocha'da aynı seçenek bademle satılabilir: kapanmaz.
    await quarantine(yulaf, 'Y1');
    expect(await optMark()).toBeUndefined();
    // Badem de engellenince seçenek hiçbir üründe satılamaz: kapanır.
    await quarantine(badem, 'B1');
    expect(await optMark()).toMatchObject({ reason: 'LOT_BLOCKED' });
  });
});
