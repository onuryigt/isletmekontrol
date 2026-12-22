/**
 * Kritik seviye girilmemişse "stoklar yeterli" denmez: stok özetleri kaç
 * üründe seviye olduğunu ve kaçında hiç girilmediğini döner, asistan da
 * yanıtında bunu söyler.
 */
import { INestApplication } from '@nestjs/common';

import { as, createTestApp, signup, SignedUp } from './helpers';

jest.setTimeout(120_000);

describe('kritik seviye girilmemiş ürünler', () => {
  let app: INestApplication;
  let A: SignedUp;
  let kadikoyId: string;
  let merkezDepo: string;
  let kadikoyDepo: string;
  let cat: string;
  let kg: string;
  const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

  const api = () => as(app, A.token, A.accountId);
  const get = async (path: string, q: object = {}) => (await api().get(path).query(q).expect(200)).body;
  const product = async (name: string, criticalLevel?: number) =>
    (await api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: kg, type: 'RAW', ...(criticalLevel === undefined ? {} : { criticalLevel }) }).expect(201)).body.id as string;
  const entry = (warehouseId: string, productId: string) => api().post('/stock/entries').send({ warehouseId, entryDate: today, lines: [{ productId, quantity: 5, unitId: kg, unitPrice: 2_000 }] }).expect(201);
  const branchLevel = (productId: string, branchId: string, criticalLevel: number | null) => api().put(`/stock/products/${productId}/branch-levels`).send({ levels: [{ branchId, criticalLevel }] }).expect(200);
  const ask = async () => (await api().post('/ai/ask').send({ text: 'Kritik seviyedeki stoklar hangileri?', tool: 'critical_stock' }).expect(200)).body.messages[1].content as string;
  const counts = (levelProductCount: number, levelTrackedCount: number, levelMissingCount: number) => ({ levelProductCount, levelTrackedCount, levelMissingCount });
  /** Aynı sayı bütün özetlerde aynı olmalı. */
  async function everywhere(expected: object) {
    const b = { businessId: A.businessId };
    expect(await get('/stock/overview')).toMatchObject(expected);
    for (const path of ['/stock/levels', '/stock/levels/critical', '/stock/levels/matrix', '/stock/products']) {
      expect({ path, ...(await get(path, b)).total }).toMatchObject({ path, ...expected });
      // "Yalnız kritik" süzgeci listeyi boşaltsa da seviye sayıları kalır.
      if (path !== '/stock/levels/critical') expect({ path, ...(await get(path, { ...b, critical: true })).total }).toMatchObject({ path, ...expected });
    }
  }

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Seviyesiz Kafe');
    for (const m of ['STOCK', 'AI']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kadikoyId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    kg = (await get('/stock/units')).items.find((u: any) => u.abbreviation === 'kg').id;
    const whs = (await get('/stock/warehouses')).items;
    merkezDepo = whs.find((w: any) => w.branchId === A.branchId).id;
    kadikoyDepo = whs.find((w: any) => w.branchId === kadikoyId).id;
    cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
  });
  afterAll(() => app.close());

  it('ürün yokken ve hiçbirinde seviye yokken "kritik ürün yok" denmez', async () => {
    await everywhere(counts(0, 0, 0));
    expect(await ask()).toBe('Kayıtlı stok ürünü yok; kritik stok söylenemez.');
    const un = await product('Un');
    const seker = await product('Şeker');
    await entry(merkezDepo, un);
    await entry(merkezDepo, seker);
    await everywhere(counts(2, 0, 2));
    expect(await ask()).toBe('Hiçbir üründe kritik seviye tanımlı değil (2 ürün), bu yüzden hangi stoğun azaldığını söyleyemem. Seviyeyi ürün kartından girebilirsiniz.');
    const rows = (await api().get('/stock/levels/export').query({ businessId: A.businessId, format: 'csv' }).expect(200)).text;
    expect(rows).toContain('Kritik seviye yok');
    expect(rows).not.toContain('Yeterli');
    expect((await get('/purchasing/suggestions', { warehouseId: merkezDepo }))).toMatchObject(counts(2, 0, 2));
  });

  it('seviyelerin bir bölümü girilmişse kaç üründe eksik olduğu söylenir', async () => {
    const list = (await get('/stock/products', { businessId: A.businessId })).items;
    const un = list.find((p: any) => p.name === 'Un').id;
    await api().patch(`/stock/products/${un}`).send({ criticalLevel: 2 }).expect(200);
    await everywhere(counts(2, 1, 1));
    expect(await ask()).toBe('Kritik seviyesi olan 1 ürün içinde seviyenin altına düşen yok. 1 üründe kritik seviye eksik; onların durumu tam bilinmiyor.');
    const csv = (await api().get('/stock/levels/export').query({ businessId: A.businessId, format: 'csv' }).expect(200)).text;
    expect(csv).toMatch(/Un;.*;Yeterli;/);
    expect(csv).toMatch(/Şeker;.*;Kritik seviye yok;/);
    // Kritik ürün varken de eksik sayısı yazılır.
    await api().patch(`/stock/products/${un}`).send({ criticalLevel: 9 }).expect(200);
    expect(await ask()).toBe('1 ürün kritik seviyenin altında. 1 üründe kritik seviye eksik; onların durumu tam bilinmiyor.');
    await api().patch(`/stock/products/${un}`).send({ criticalLevel: 2 }).expect(200);
  });

  it('şubeye özel seviye sayılır; ürünün bulunduğu öteki şubede seviye yoksa ürün eksik kalır; bilerek kapatılan izleme eksik değildir', async () => {
    const seker = (await get('/stock/products', { businessId: A.businessId })).items.find((p: any) => p.name === 'Şeker').id;
    await branchLevel(seker, A.branchId, 1);
    await everywhere(counts(2, 2, 0));
    await entry(kadikoyDepo, seker);
    await everywhere(counts(2, 2, 1));
    // Bir şubede seviye varken ötekinde yoksa ürünün tümüne "Yeterli" denmez.
    expect((await api().get('/stock/levels/export').query({ businessId: A.businessId, format: 'csv' }).expect(200)).text).toMatch(/Şeker;.*;Bazı şubelerde kritik seviye yok;/);
    expect(await get('/stock/overview', { branchId: A.branchId })).toMatchObject(counts(2, 2, 0));
    expect(await get('/stock/overview', { branchId: kadikoyId })).toMatchObject(counts(2, 1, 1));
    expect((await get('/stock/levels', { branchId: kadikoyId })).total).toMatchObject(counts(2, 1, 1));
    expect((await get('/stock/levels/critical', { businessId: A.businessId, branchId: kadikoyId })).total).toMatchObject(counts(2, 1, 1));
    await branchLevel(seker, kadikoyId, 0);
    await everywhere(counts(2, 2, 0));
    expect(await ask()).toBe('Kritik seviyenin altında ürün yok (2 ürün).');
  });
});
