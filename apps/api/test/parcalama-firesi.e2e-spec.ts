/** Parçalamada olağandan çok fire: kayıt, şube kıyası, maliyeti görmeyen ve başka hesap. */
import request from 'supertest';

import { addDays } from '../src/workforce/availability';
import { uniqueEmail } from './helpers';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('parçalamada olağandan çok fire', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let calisan: Kisi;
  let usta: Kisi;
  const id: Record<string, string> = {};
  const depo: Record<string, string> = {};
  const get = async (who: { token: string } = k.A, q = '') => (await k.api(who).get(`/production/cuttings/shortfalls?businessId=${k.A.businessId}${q}`).expect(200)).body;
  const cut = async (branchId: string, n: number, but: number, kemik: number) =>
    (await k.api(k.A).post('/production/cuttings').send({ sourceWarehouseId: depo[branchId], productId: id.Kuzu, quantity: 10, unitId: id.kg, day: ago(n), lines: [{ productId: id.But, quantity: but, unitId: id.kg }, { productId: id.Kemik, quantity: kemik * 1000, unitId: id.g }] }).expect(201)).body;

  beforeAll(async () => {
    k = await merkezKit('Parça Fire');
    await k.api(k.A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    for (const w of (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items) depo[w.branchId] = w.id;
    for (const u of (await k.api(k.A).get('/stock/units').expect(200)).body.items) id[u.abbreviation] = u.id;
    const cat = (await k.api(k.A).post('/stock/categories').send({ businessId: k.A.businessId, name: 'Et' }).expect(201)).body.id;
    for (const name of ['Kuzu', 'But', 'Kemik']) id[name] = (await k.api(k.A).post('/stock/products').send({ businessId: k.A.businessId, categoryId: cat, name, type: 'RAW', unitId: id.kg }).expect(201)).body.id;
    for (const b of [k.A.branchId, k.sube2]) await k.api(k.A).post('/stock/entries').send({ warehouseId: depo[b], entryDate: ago(90), lines: [{ productId: id.Kuzu, quantity: 200, unitId: id.kg, unitPrice: 40_000 }] }).expect(201);
    for (const n of [60, 50, 40, 20, 12, 6]) {
      await cut(k.A.branchId, n, 6, 3.2); // fire %8
      await cut(k.sube2, n, 5.4, 3.1); // fire %15
    }
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    const rol = (await k.api(k.A).post('/roles').send({ name: 'Yalnız üretim', permissions: [{ permission: 'PRODUCTION_MANAGE', scope: 'BRANCH' }] }).expect(201)).body.id;
    const davet = (await k.api(k.A).post('/invitations').send({ email: uniqueEmail('usta'), roleId: rol, units: [{ branchId: k.A.branchId }] }).expect(201)).body.token;
    const kabul = await request(k.app.getHttpServer()).post('/invitations/accept').send({ token: davet, fullName: 'Usta Bir', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    usta = { token: kabul.body.accessToken, membershipId: kabul.body.membershipId };
    calisan = await k.davet('Personel', 'Çalışan Bir', [{ branchId: k.A.branchId }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('alıştığından çok fire veren kaydı, tutarını ve eksik parçayı; sürekli çok veren şubeyi söyler', async () => {
    expect(await get()).toMatchObject({ from: ago(29), to: today, count: 0, items: [] });
    const bad = await cut(k.A.branchId, 2, 5.2, 3);
    const d = await get();
    expect(d).toMatchObject({ count: 1, amount: 40_000 });
    expect(d.items).toMatchObject([{ id: bad.id, no: bad.no, day: ago(2), branch: { id: k.A.branchId }, product: { name: 'Kuzu' }, unit: 'kg', wastePercent: 18, usualPercent: 8, extra: 1, amount: 40_000, piece: { product: { name: 'But' }, missing: 0.8 } }]);
    expect(d.branches).toMatchObject([{ branch: { id: k.sube2 }, product: { name: 'Kuzu' }, wastePercent: 15, othersPercent: 8, cuttings: 3, extra: 2.1, unit: 'kg', amount: 84_000 }]);
    expect(await get(k.A, `&branchId=${k.sube2}`)).toMatchObject({ count: 0, items: [], branches: [{ branch: { id: k.sube2 } }] });
    expect(await get(k.A, `&from=${ago(70)}&to=${ago(3)}`)).toMatchObject({ count: 0, branches: [{ cuttings: 6 }] });
    // Geri alınan kayıt söylenmez.
    await k.api(k.A).post(`/production/cuttings/${bad.id}/reverse`).send({ reason: 'yanlış tartı' }).expect(200);
    expect((await get()).count).toBe(0);
    await cut(k.A.branchId, 1, 5.2, 3);
  });

  it('şube müdürü yalnız kendi şubesini görür; maliyeti görmeyene tutar gitmez; yetkisiz ve başka hesap okuyamaz', async () => {
    const d = await get(mudur);
    expect(d.items.map((i: any) => i.branch.id)).toEqual([k.A.branchId]);
    expect(d.branches).toEqual([]);
    expect(await get(usta)).toMatchObject({ count: 1, amount: null, items: [{ extra: 1, amount: null }] });
    await k.api(mudur).get(`/production/cuttings/shortfalls?businessId=${k.A.businessId}&branchId=${k.sube2}`).expect(403);
    await k.api(calisan).get(`/production/cuttings/shortfalls?businessId=${k.A.businessId}`).expect(403);
    const res = await k.api(k.B, k.B).get(`/production/cuttings/shortfalls?businessId=${k.A.businessId}`);
    expect([403, 404]).toContain(res.status);
  });
});
