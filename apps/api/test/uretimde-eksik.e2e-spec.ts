/** Üretimde malzeme yetmezse: eldekiyle ne kadar çıkar, eksik nereden gelir (docs/sozlesme/uretimde-eksik-malzeme.md). */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { istDay } from './pos5-kit';

type Row = Record<string, any>;

describe('üretimde eksik malzeme', () => {
  let app: INestApplication;
  let A: SignedUp;
  let depot: string, cold: string, moda: string, modaDepot: string, kg: string, piece: string, category: string;
  let un: string, seker: string, hamur: string, kek: string, hamurRecipe: string, kekRecipe: string, supplierId: string;
  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const make = async (path: string, body: object) => (await api().post(path).send(body).expect(201)).body.id as string;
  const need = async (recipe: string, quantity: number, p?: { token: string }): Promise<Row> => (await api(p).get(`/production/recipes/${recipe}/requirement`).query({ warehouseId: depot, quantity }).expect(200)).body;
  const buy = (warehouseId: string, productId: string, quantity: number, extra: object = {}) => api().post('/stock/entries').send({ warehouseId, lines: [{ productId, quantity, unitId: kg, unitPrice: 1_000, ...extra }] }).expect(201);
  const source = (r: Row, id: string) => r.shortage.sources.find((s: Row) => s.productId === id);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Eksik Mutfak');
    for (const m of ['STOCK', 'FINANCE']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const units = (await api().get('/stock/units').expect(200)).body.items as Row[];
    kg = units.find((u) => u.abbreviation === 'kg')!.id;
    piece = units.find((u) => u.abbreviation === 'adet')!.id;
    moda = await make('/branches', { businessId: A.businessId, name: 'Moda' });
    const whs = (await api().get('/stock/warehouses').expect(200)).body.items as Row[];
    depot = whs.find((w) => w.isSales && w.branchId === A.branchId)!.id;
    modaDepot = whs.find((w) => w.branchId === moda)?.id ?? (await make('/stock/warehouses', { branchId: moda, name: 'Moda depo' }));
    cold = await make('/stock/warehouses', { branchId: A.branchId, name: 'Soğuk Oda' });
    category = await make('/stock/categories', { businessId: A.businessId, name: 'Mutfak' });
    const card = (name: string, type: string, unitId = kg, extra: object = {}) => make('/stock/products', { businessId: A.businessId, categoryId: category, name, unitId, type, ...extra });
    un = await card('Un', 'RAW');
    seker = await card('Şeker', 'RAW', kg, { trackLots: true });
    hamur = await card('Hamur', 'SEMI');
    kek = await card('Kek', 'SEMI', piece);
    const recipe = (stockProductId: string, yieldQuantity: number, lines: [string, number][]) => make('/stock/recipes', { businessId: A.businessId, kind: 'SEMI', stockProductId, yieldQuantity, lines: lines.map(([productId, quantity]) => ({ productId, quantity, unitId: kg })) });
    hamurRecipe = await recipe(hamur, 1, [[un, 0.5], [seker, 0.1]]);
    kekRecipe = await recipe(kek, 1, [[hamur, 0.3]]);
    supplierId = await make('/finance/parties', { businessId: A.businessId, name: 'Güven Toptan', isSupplier: true });
    await buy(depot, un, 10);
    await buy(depot, seker, 3, { lotNo: 'S-1' });
  });
  afterAll(() => app.close());

  it('yeterliyse hesap boştur; yetmezse en çok üretilecek miktarı ve sınırlayan malzemeyi yazar', async () => {
    expect(await need(hamurRecipe, 20)).toMatchObject({ short: false, shortage: null });
    // 40 kg: 20 kg un (10 var), 4 kg şeker (3 var). Un yarıya, şeker 30 kiloya yeter.
    const r = await need(hamurRecipe, 40);
    expect(r).toMatchObject({ short: true, shortage: { canMake: 20, limitedBy: un, searched: true } });
    expect(source(r, un)).toEqual({ productId: un, unitId: kg, warehouse: null, transfer: null, order: null, recipeId: null });
    expect(source(r, seker)).toMatchObject({ warehouse: null });
  });

  it('adetli üründe tam sayıya iner; yarı mamulün kendi reçetesi önerilir', async () => {
    await buy(cold, hamur, 1);
    await api().post('/stock/transfers').send({ sourceWarehouseId: cold, targetWarehouseId: depot, lines: [{ productId: hamur, quantity: 1, unitId: kg }] }).expect(201);
    const r = await need(kekRecipe, 10);
    expect(r.shortage).toMatchObject({ canMake: 3, limitedBy: hamur, sources: [{ productId: hamur, recipeId: hamurRecipe }] });
  });

  it('başka şube kritik seviyesine inmeden verir; aynı şubenin deposu eksiği karşılıyorsa öne geçer', async () => {
    await buy(modaDepot, un, 12);
    await api().put(`/stock/products/${un}/branch-levels`).send({ levels: [{ branchId: moda, criticalLevel: 4 }] }).expect(200);
    expect(source(await need(hamurRecipe, 40), un).warehouse).toEqual({ id: modaDepot, name: expect.any(String), branchId: moda, branchName: 'Moda', quantity: 8 });
    await buy(cold, un, 10);
    expect(source(await need(hamurRecipe, 40), un).warehouse).toMatchObject({ id: cold, branchId: A.branchId, quantity: 10 });
    // Soğuk Oda 10 kg'dan 7'sini başka yere hazırlıyor: kalan 3; Moda 8 verebilir.
    const t = (await api().post('/stock/transfers').send({ sourceWarehouseId: cold, targetWarehouseId: modaDepot, prepare: true, lines: [{ productId: un, quantity: 7, unitId: kg }] }).expect(201)).body;
    expect(source(await need(hamurRecipe, 40), un).warehouse).toMatchObject({ id: cold, quantity: 3 });
    await api().post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Vazgeçildi' }).expect((x) => expect(x.status).toBeLessThan(300));
  });

  it('yoldaki sevkiyat ve bekleyen sipariş; karantinadaki parti elde sayılmaz', async () => {
    await buy(modaDepot, seker, 6, { lotNo: 'M-1' });
    await api().post('/stock/transfers').send({ sourceWarehouseId: modaDepot, targetWarehouseId: depot, prepare: true, lines: [{ productId: seker, quantity: 2, unitId: kg }] }).expect(201);
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depot, supplierId, expectedDate: istDay(-3), lines: [{ productId: seker, unitId: kg, quantity: 25, unitPrice: 1_000 }] }).expect(201)).body;
    expect(source(await need(hamurRecipe, 40), seker)).toMatchObject({ transfer: { quantity: 2 }, order: null }); // taslak sipariş beklenmez
    await api().post(`/purchasing/orders/${o.id}/approve`).expect((x) => expect(x.status).toBeLessThan(300));
    expect(source(await need(hamurRecipe, 40), seker)).toMatchObject({ warehouse: { id: modaDepot, quantity: 1 }, transfer: { quantity: 2 }, order: { id: o.id, supplierName: 'Güven Toptan', quantity: 25, expectedDate: istDay(-3) } });

    // Günü geçmiş sipariş, günü belli olanı gizlemez.
    const late = (await api().post('/purchasing/orders').send({ warehouseId: depot, supplierId, expectedDate: istDay(0), lines: [{ productId: seker, unitId: kg, quantity: 1, unitPrice: 1_000 }] }).expect(201)).body;
    await api().post(`/purchasing/orders/${late.id}/approve`).expect((x) => expect(x.status).toBeLessThan(300));
    expect(source(await need(hamurRecipe, 40), seker).order).toMatchObject({ id: late.id });
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await db.query('UPDATE purchase_orders SET expected_date = $2::date WHERE id = $1', [late.id, istDay(2)]);
    await db.end();
    expect(source(await need(hamurRecipe, 40), seker).order).toMatchObject({ id: o.id });

    const lots = (await api().get('/stock/lots').query({ businessId: A.businessId }).expect(200)).body.items as Row[];
    await api().post(`/stock/lots/${lots.find((l) => l.lotNo === 'S-1')!.id}/quarantine`).send({ reason: 'Koku var' }).expect((x) => expect(x.status).toBeLessThan(300));
    const r = await need(hamurRecipe, 40);
    expect(r.shortage).toMatchObject({ canMake: 0, limitedBy: seker });
    // Eksik de karantinasız hesaplanır: 3 kg değil, 4 kg'ın tamamı gerekir.
    expect(r.items.find((i: Row) => i.productId === seker)).toMatchObject({ required: 4, available: 0, blocked: 3, shortage: 4, lotBlocked: true });
  });

  it('yalnız kendi şubesini gören, öteki şubenin stoğunu görmez; stok yetkisi olmayana "yok" denmez', async () => {
    const worker = async (permissions: string[]) => {
      const roleId = await make('/roles', { name: `Rol ${permissions.join()}`, permissions: permissions.map((permission) => ({ permission, scope: 'BRANCH' })) });
      const inv = await api().post('/invitations').send({ email: uniqueEmail('eksik'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
      const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Görevli', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
      return { token: acc.body.accessToken as string };
    };
    const cook = await need(hamurRecipe, 40, await worker(['STOCK_VIEW', 'PRODUCTION_MANAGE']));
    expect(cook.shortage.searched).toBe(true);
    expect(source(cook, seker)).toMatchObject({ warehouse: null, order: { quantity: 25 } });
    expect(source(cook, un).warehouse).toMatchObject({ id: cold });
    const helper = await need(hamurRecipe, 40, await worker(['PRODUCTION_MANAGE']));
    expect(helper.shortage.searched).toBe(false);
    expect(source(helper, seker)).toMatchObject({ warehouse: null, order: null });
  });

  it('temiz parti yetiyorsa ya da parti takibi kapalıysa karantina eksik göstermez', async () => {
    const db2 = new Client({ connectionString: testEnv().ownerUrl });
    await db2.connect();
    // Kayıtla aynı kural: temiz parti yetiyorsa karantina eksik göstermez; satış partisiz düştüyse de.
    await buy(depot, seker, 5, { lotNo: 'TEMIZ-1' });
    await db2.query('UPDATE stock_levels SET quantity = 6 WHERE warehouse_id = $1 AND product_id = $2', [depot, seker]);
    const clean = await need(hamurRecipe, 40);
    expect(clean.items.find((i: Row) => i.productId === seker)).toMatchObject({ required: 4, available: 5, blocked: 1, shortage: 0, lotBlocked: false });
    await db2.query('UPDATE stock_products SET track_lots = false WHERE id = $1', [seker]);
    expect((await need(hamurRecipe, 40)).items.find((i: Row) => i.productId === seker)).toMatchObject({ available: 6, blocked: 0, lotBlocked: false });
    await db2.end();
  });
});
