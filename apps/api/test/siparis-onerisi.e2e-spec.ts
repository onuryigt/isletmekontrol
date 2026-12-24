/**
 * Sipariş önerisi: günde 8 bardak tüketen şubeye 3.856 bardak önermişti.
 * Üç neden: tüketim izlenmediği günlere de bölünüyordu, şubeye özel seviye
 * okunmuyordu ve aylarca yetecek azami seviye uyarı vermiyordu.
 */
import { INestApplication } from '@nestjs/common';

import { as, createTestApp, signup, SignedUp } from './helpers';

const day = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - back * 86_400_000));

describe('sipariş önerisi: tüketim ve seviye', () => {
  let app: INestApplication;
  let A: SignedUp;
  let depo: string;
  let adet: string;
  let cat: string;
  let reasonId: string;
  const api = () => as(app, A.token, A.accountId);
  const product = async (name: string, levels: object) =>
    (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: adet, ...levels }).expect(201)).body.id as string;
  const entry = (productId: string, quantity: number, back: number) =>
    api().post('/stock/entries').send({ warehouseId: depo, entryDate: day(back), lines: [{ productId, quantity, unitId: adet, unitPrice: 220 }] }).expect(201);
  const use = (productId: string, quantity: number, back: number) =>
    api().post('/stock/wastes').send({ warehouseId: depo, wasteDate: day(back), lines: [{ productId, quantity, unitId: adet, reasonId }] }).expect(201);
  const suggestion = async (productId: string, lang = 'tr') =>
    (await api().get('/purchasing/suggestions').query({ warehouseId: depo, coverDays: 7 }).set('Accept-Language', lang).set('X-Panel-Language', lang).expect(200)).body.items.find((i: any) => i.product.id === productId);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Bardak Kafe');
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    adet = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Ambalaj' }).expect(201)).body.id;
    reasonId = (await api().get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
  });
  afterAll(() => app?.close());

  it('yeni izlenen ürünün ortalaması yalnız izlendiği günlere bölünür', async () => {
    const id = await product('Pipet', { criticalLevel: 100 });
    await entry(id, 200, 9);
    await use(id, 80, 5);
    await use(id, 40, 1);
    // 10 gündür izleniyor: günde 12 (28 güne bölünse 4,286). Hedef 100 + 7 × 12; takvim yokken 7 gün sonra gelir.
    const row = await suggestion(id);
    expect(row).toMatchObject({ dailyUse: 12, target: 184, stock: 80 });
    expect(row.why.join(' ')).toContain('Son 10 günde günlük ortalama 12');
  });

  it('birkaç günlük ürün en az yedi güne bölünür', async () => {
    const id = await product('Kapak', { criticalLevel: 100 });
    await entry(id, 100, 1);
    await use(id, 14, 0);
    expect(await suggestion(id)).toMatchObject({ dailyUse: 2 });
  });

  it('şubenin kendi kritik ve azami seviyesi kartınkinin yerine geçer', async () => {
    const id = await product('Bardak 12 oz', { criticalLevel: 300, maxLevel: 4_000 });
    await entry(id, 180, 40);
    await api().put(`/stock/products/${id}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: 200, maxLevel: 500 }] }).expect(200);
    expect(await suggestion(id)).toMatchObject({ critical: 200, max: 500, target: 500, quantity: 320 });
    await api().put(`/stock/products/${id}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: 0, maxLevel: 0 }] }).expect(200);
    expect(await suggestion(id)).toBeUndefined();
  });

  it('seviye sayıları şubenin kendi seviyesini görür', async () => {
    const id = await product('Kase', {});
    await entry(id, 50, 40);
    const own = (criticalLevel: number | null, maxLevel: number | null) => api().put(`/stock/products/${id}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel, maxLevel }] }).expect(200);
    const counts = async () => {
      const b = (await api().get('/purchasing/suggestions').query({ warehouseId: depo, coverDays: 7 }).expect(200)).body;
      return { products: b.levelProductCount, tracked: b.levelTrackedCount, missing: b.levelMissingCount };
    };
    const start = await counts();
    expect(start.missing).toBeGreaterThan(0);
    await own(80, 200);
    expect(await counts()).toEqual({ products: start.products, tracked: start.tracked + 1, missing: start.missing - 1 });
    // 0: bu şubede izlenmez; seviyesi eksik de sayılmaz.
    await own(0, 0);
    expect(await counts()).toEqual({ products: start.products, tracked: start.tracked, missing: start.missing - 1 });
    await own(null, null);
    expect(await counts()).toEqual(start);
  });

  it('azami seviye aylarca yetecek miktar istiyorsa kaç gün yeteceği yazılır', async () => {
    const id = await product('Bardak 8 oz', { criticalLevel: 300, maxLevel: 4_000 });
    await entry(id, 404, 40);
    await use(id, 224, 10);
    const row = await suggestion(id);
    // Azami seviye sipariş için hedeftir, değişmez; günde 8 bardakla 4.000 bardak 500 gün yeter.
    expect(row).toMatchObject({ dailyUse: 8, target: 4_000, daysCovered: 500 });
    expect(row.deviations).toContain('Azami seviye (4.000 adet) bu tüketimle 500 gün yeter; miktarı ve seviyeyi gözden geçirin.');
    expect((await suggestion(id, 'en')).deviations).toContain('At this rate the maximum level (4,000 adet) lasts 500 days; review the quantity and the level.');

    const normal = await product('Peçete', { criticalLevel: 100, maxLevel: 300 });
    await entry(normal, 324, 40);
    await use(normal, 224, 10);
    const ok = await suggestion(normal);
    expect(ok).toMatchObject({ dailyUse: 8, daysCovered: 37 });
    expect(ok.deviations.join(' ')).not.toContain('Azami seviye');
  });
});
