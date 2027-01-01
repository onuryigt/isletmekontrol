/** Zayi sınırı: son 30 tam gün, ciroya oran, kim görür ve yazar. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('zayi sınırı', () => {
  let k: MerkezKit;
  let depo: string;
  let ekmek: string;
  let skt: string;
  let kg: string;
  let mudur: Kisi;
  let calisan: Kisi;
  const list = async (p: { token: string } = k.A, q = '') => (await k.api(p).get(`/stock/wastes/limits${q}`).expect(200)).body;
  const put = (p: { token: string }, limitPct: unknown, branchId = k.A.branchId, account = k.A) => k.api(p, account).put('/stock/wastes/limits').send({ items: [{ branchId, limitPct }] });
  const waste = (n: number, quantity: number) => k.api(k.A).post('/stock/wastes').send({ warehouseId: depo, wasteDate: ago(n), force: true, lines: [{ productId: ekmek, quantity, unitId: kg, reasonId: skt }] }).expect(201);
  const of = (d: any) => d.items.find((i: any) => i.branchId === k.A.branchId);

  beforeAll(async () => {
    k = await merkezKit('Zayi Sınırı');
    for (const m of ['STOCK', 'FINANCE', 'SALES']) await k.api(k.A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    depo = (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.A.branchId).id;
    kg = (await k.api(k.A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const cat = (await k.api(k.A).post('/stock/categories').send({ businessId: k.A.businessId, name: 'Fırın' }).expect(201)).body.id;
    ekmek = (await k.api(k.A).post('/stock/products').send({ businessId: k.A.businessId, categoryId: cat, name: 'Ekmek', type: 'RAW', unitId: kg }).expect(201)).body.id;
    skt = (await k.api(k.A).get(`/stock/waste-reasons?businessId=${k.A.businessId}`).expect(200)).body.items[0].id;
    await k.api(k.A).post('/stock/entries').send({ warehouseId: depo, lines: [{ productId: ekmek, quantity: 500, unitId: kg, unitPrice: 1000 }] }).expect(201);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    calisan = await k.davet('Personel', 'Çalışan Bir', [{ branchId: k.A.branchId }]);
    // 20 gün, günde 1.000,00 ciro.
    await k.db.query(
      `INSERT INTO manual_revenues (id, account_id, business_id, branch_id, business_date, total, entered_by_name, updated_at) SELECT gen_random_uuid(), $1, $4, $2, $3::date - n, 100000, 'Deneme', now() FROM generate_series(1, 20) n`,
      [k.A.accountId, k.A.branchId, today, k.A.businessId],
    );
    await waste(2, 30);
    await waste(3, 20);
    await waste(0, 99); // bugün sayılmaz
    await waste(25, 99); // o gün ciro yok
  });
  afterAll(() => k.kapat());

  it('oran, aşan tutar ve ürün; sınır değişince ve kalkınca', async () => {
    expect(of(await list())).toMatchObject({ limitPct: null, days: 20, cost: 50_000, unpriced: 0, noRevenue: 1, revenue: 2_000_000, ratio: 2.5, over: false, products: [], canEdit: true });
    await put(k.A, 1.5).expect(200);
    const d = await list();
    expect(d).toMatchObject({ from: ago(30), to: ago(1) });
    expect(of(d)).toMatchObject({ limitPct: 1.5, allowed: 30_000, over: true, products: [{ name: 'Ekmek', cost: 50_000 }] });
    expect((await list(k.A, `?branchId=${k.sube2}`)).items).toMatchObject([{ branchId: k.sube2, limitPct: null, ratio: null }]);
    await put(k.A, 1.5).expect(200);
    await put(k.A, 2.5).expect(200);
    expect(of(await list()).over).toBe(false);
    await put(k.A, null).expect(200);
    expect(of(await list()).limitPct).toBeNull();
    expect(await k.izler('stock.waste_limit_saved')).toHaveLength(3);
  });

  it('geçersiz değer, çalışan, başka şube ve başka hesap yazamaz; şube müdürü yalnız kendi şubesini görür', async () => {
    for (const bad of [0, 51, 1.25, '2', undefined]) await put(k.A, bad).expect(400);
    await put(calisan, 2).expect(403);
    await put(mudur, 2, k.sube2).expect(403);
    await put(k.B, 2, k.A.branchId, k.B).expect(403);
    expect((await list(mudur)).items.every((i: any) => i.branchId === k.A.branchId)).toBe(true);
  });

  it('ciroyu göremeyene şube gelmez', async () => {
    await k.db.query(`DELETE FROM role_permissions WHERE permission IN ('SALES_VIEW', 'FINANCE_VIEW') AND role_id = (SELECT role_id FROM memberships WHERE id = $1)`, [mudur.membershipId]);
    expect((await list(mudur)).items).toEqual([]);
    await put(mudur, 2).expect(403);
  });
});
