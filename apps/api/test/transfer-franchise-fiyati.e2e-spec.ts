/**
 * Franchise'a kâr payıyla mal gönderme: fiyat kuraldan gelir, alan işletmenin
 * kartı bu fiyatla maliyetlenir, gönderenin maliyeti değişmez ve alan taraf
 * maliyetle oranı görmez. Veritabanı ortaktır: her şey kendi hesabında ölçülür.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, setBusinessModel, signup, SignedUp, uniqueEmail } from './helpers';

describe("franchise'a kâr payıyla transfer", () => {
  let app: INestApplication;
  let A: SignedUp;
  let bayi: { token: string };
  let bayiBusiness: string;
  let bayiBranch: string;
  let merkezDepo: string;
  let bayiDepo: string;
  let kgId: string;
  let cats: Record<string, string>;

  const TR = '/stock/transfers';
  const RULES = '/stock/transfer-price-rules';
  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const product = async (businessId: string, name: string, code: string) => (await api().post('/stock/products').send({ businessId, categoryId: cats[businessId], name, code, unitId: kgId, type: 'RAW' }).expect(201)).body.id as string;
  const cost = async (id: string) => (await api().get(`/stock/products/${id}`).expect(200)).body.product.lastCost;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Marka Merkez');
    await setBusinessModel(A.accountId, 'FRANCHISE');
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    bayiBusiness = (await api().post('/businesses').send({ name: 'Bayi Kadıköy' }).expect(201)).body.id;
    const branches = (await api().get('/branches').expect(200)).body;
    const found = (branches.items ?? branches).find((b: any) => b.businessId === bayiBusiness);
    bayiBranch = found?.id ?? (await api().post('/branches').send({ businessId: bayiBusiness, name: 'Kadıköy' }).expect(201)).body.id;
    const role = (await api().post('/roles').send({ name: 'Bayi stokçusu', permissions: ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_TRANSFER'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    const inv = await api().post('/invitations').send({ email: uniqueEmail('bayi'), roleId: role, units: [{ branchId: bayiBranch }] }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Bayi Stokçusu', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    bayi = { token: acc.body.accessToken };
    kgId = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const whs = (await api().get('/stock/warehouses').expect(200)).body.items;
    merkezDepo = whs.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    bayiDepo = whs.find((w: any) => w.branchId === bayiBranch && w.isSales).id;
    cats = {};
    for (const b of [A.businessId, bayiBusiness]) cats[b] = (await api().post('/stock/categories').send({ businessId: b, name: 'Kuru gıda' }).expect(201)).body.id;
  });
  afterAll(() => app.close());

  it('alan işletmenin maliyeti kural fiyatı olur; gönderenin maliyeti değişmez, alan oranı görmez', async () => {
    const ours = await product(A.businessId, 'Çekirdek kahve', 'KHV-1');
    const theirs = await product(bayiBusiness, 'Çekirdek kahve', 'KHV-1');
    await api().post('/stock/entries').send({ warehouseId: merkezDepo, lines: [{ productId: ours, quantity: 50, unitId: kgId, unitPrice: 40_000 }] }).expect(201);
    await api(bayi).put(RULES).send({ sourceWarehouseId: merkezDepo, targetWarehouseIds: [bayiDepo], markupBp: 0 }).expect(403);
    const rule = (await api().put(RULES).send({ sourceWarehouseId: merkezDepo, targetWarehouseIds: [bayiDepo], markupBp: 2_000 }).expect(200)).body.items[0];
    expect(rule).toMatchObject({ markupBp: 2_000, crossBusiness: true, targetBusinessName: 'Bayi Kadıköy' });

    const t = (await api().post(TR).send({ sourceWarehouseId: merkezDepo, targetWarehouseId: bayiDepo, lines: [{ productId: ours, quantity: 10, unitId: kgId }], receiveNow: false }).expect(201)).body;
    expect(t).toMatchObject({ status: 'IN_TRANSIT', totalAmount: 480_000 });
    expect(t.lines[0]).toMatchObject({ unitPrice: 48_000, priceSource: 'RULE' });
    // Kural yolda iken değişse de gönderilen fiyat geçerlidir.
    await api().put(RULES).send({ sourceWarehouseId: merkezDepo, targetWarehouseIds: [bayiDepo], markupBp: 9_000 }).expect(200);
    const seen = (await api(bayi).post(`${TR}/${t.id}/receive`).send({}).expect(200)).body;
    expect(seen.lines[0]).toMatchObject({ unitPrice: 48_000, priceSource: null, suggestedUnitPrice: null });
    expect(await cost(theirs)).toBe(48_000);
    expect(await cost(ours)).toBe(40_000);

    expect((await api(bayi).get(RULES).expect(200)).body.items).toEqual([]);
    await api(bayi).post(`${TR}/prices`).send({ sourceWarehouseId: merkezDepo, targetWarehouseId: bayiDepo, lines: [{ productId: ours, unitId: kgId }] }).expect(403);
  });

  it('elle yazılan fiyat alan işletmenin maliyetine de aynen gider', async () => {
    const ours = await product(A.businessId, 'Bardak', 'BRD-1');
    const theirs = await product(bayiBusiness, 'Bardak', 'BRD-1');
    await api().post('/stock/entries').send({ warehouseId: merkezDepo, lines: [{ productId: ours, quantity: 50, unitId: kgId, unitPrice: 1_000 }] }).expect(201);
    await api().put(RULES).send({ sourceWarehouseId: merkezDepo, targetWarehouseIds: [bayiDepo], markupBp: 2_000 }).expect(200);
    const t = (await api().post(TR).send({ sourceWarehouseId: merkezDepo, targetWarehouseId: bayiDepo, lines: [{ productId: ours, quantity: 1, unitId: kgId, unitPrice: 1_050 }], receiveNow: true }).expect(201)).body;
    expect(t.lines[0]).toMatchObject({ unitPrice: 1_050, priceSource: 'MANUAL', suggestedUnitPrice: 1_200 });
    expect(await cost(theirs)).toBe(1_050);
  });

  it('hesap verisi dökümünde transfer fiyat kuralları vardır; başka hesabınki boştur', async () => {
    await api().put(RULES).send({ sourceWarehouseId: merkezDepo, targetWarehouseIds: [bayiDepo], markupBp: 1_500, note: 'Bayi payı' }).expect(200);
    const dump = async (who: SignedUp) => (await as(app, who.token, who.accountId).get('/account/export').expect(200)).body.stock.transferPriceRules;
    expect(await dump(A)).toEqual([expect.objectContaining({ sourceWarehouseId: merkezDepo, targetWarehouseId: bayiDepo, markupBp: 1_500, note: 'Bayi payı' })]);
    expect(await dump(await signup(app, 'Komşu Marka'))).toEqual([]);
  });
});
