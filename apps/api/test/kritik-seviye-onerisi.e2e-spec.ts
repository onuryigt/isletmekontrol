/** Kullanıma göre kritik seviye: öneri, yazma, tek şubede ürün kartı, yetki. */
import { addDays } from '../src/workforce/availability';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
const ago = (n: number) => addDays(today, -n);

describe('kullanıma göre kritik seviye', () => {
  let k: MerkezKit;
  let depo: string;
  let kg: string;
  let cat: string;
  let skt: string;
  let hal: string;
  const p: Record<string, string> = {};
  let calisan: Kisi;
  let mudur: Kisi;
  const advice = async (who: { token: string } = k.A, q = '') => (await k.api(who).get(`/stock/levels/advice?businessId=${k.A.businessId}${q}`).expect(200)).body;
  const put = (who: { token: string }, items: unknown[], account = k.A) => k.api(who, account).put('/stock/levels/advice').send({ items });
  const product = async (name: string, body: object = {}) => (p[name] = (await k.api(k.A).post('/stock/products').send({ businessId: k.A.businessId, categoryId: cat, name, type: 'RAW', unitId: kg, ...body }).expect(201)).body.id);
  const waste = (n: number, lines: [string, number][]) => k.api(k.A).post('/stock/wastes').send({ warehouseId: depo, wasteDate: ago(n), force: true, lines: lines.map(([name, quantity]) => ({ productId: p[name], quantity, unitId: kg, reasonId: skt })) }).expect(201);
  const names = (d: any) => d.items.map((i: any) => [i.kind, i.name]);

  beforeAll(async () => {
    k = await merkezKit('Kritik Öneri');
    for (const m of ['STOCK', 'FINANCE']) await k.api(k.A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await k.api(k.B, k.B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    depo = (await k.api(k.A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.A.branchId).id;
    kg = (await k.api(k.A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    cat = (await k.api(k.A).post('/stock/categories').send({ businessId: k.A.businessId, name: 'Gıda' }).expect(201)).body.id;
    skt = (await k.api(k.A).get(`/stock/waste-reasons?businessId=${k.A.businessId}`).expect(200)).body.items[0].id;
    hal = (await k.api(k.A).post('/finance/parties').send({ businessId: k.A.businessId, name: 'Hal', isSupplier: true }).expect(201)).body.id;
    await k.api(k.A).put(`/purchasing/schedules/${hal}`).send({ businessId: k.A.businessId, weekdays: [1, 2, 3, 4, 5, 6, 7], leadDays: 3 }).expect(200);
    await product('Az', { criticalLevel: 3, maxLevel: 7 });
    await product('Yok');
    await product('Çok', { criticalLevel: 100 });
    await product('Yerinde', { criticalLevel: 8 });
    await product('Seyrek', { criticalLevel: 1 });
    await product('Yeni');
    await k.api(k.A).post('/stock/entries').send({ warehouseId: depo, entryDate: ago(40), lines: ['Az', 'Yok', 'Çok', 'Yerinde', 'Seyrek'].map((n) => ({ productId: p[n], quantity: 500, unitId: kg, unitPrice: 1000 })) }).expect(201);
    await k.db.query('UPDATE stock_entries SET supplier_id = $1 WHERE business_id = $2', [hal, k.A.businessId]);
    await k.api(k.A).post('/stock/entries').send({ warehouseId: depo, entryDate: ago(6), lines: [{ productId: p.Yeni, quantity: 500, unitId: kg, unitPrice: 1000 }] }).expect(201);
    for (let n = 1; n <= 28; n += 1) await waste(n, [['Az', 2], ['Yok', 2], ['Çok', 2], ['Yerinde', 2], ...(n <= 3 ? [['Seyrek', 50] as [string, number]] : []), ...(n <= 6 ? [['Yeni', 9] as [string, number]] : [])]);
    await waste(0, [['Az', 99]]); // bugün sayılmaz
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    calisan = await k.davet('Personel', 'Çalışan Bir', [{ branchId: k.A.branchId }]);
  }, 120_000);
  afterAll(() => k.kapat());

  it('az, yazılmamış ve çok olanı söyler; seyrek ve yeni ürüne karışmaz', async () => {
    const d = await advice();
    expect(names(d)).toEqual([['LOW', 'Az'], ['MISSING', 'Yok'], ['HIGH', 'Çok']]);
    expect(d).toMatchObject({ windowDays: 28, counts: { LOW: 1, MISSING: 1, HIGH: 1 }, unknownBranches: [] });
    expect(d.items[0]).toMatchObject({ branchId: k.A.branchId, perDay: 2, waitDays: 3, waitKnown: true, supplierName: 'Hal', need: 6, suggested: 8, suggestedMax: 22, canEdit: true });
    expect((await advice(k.A, `&branchId=${k.sube2}`)).items).toEqual([]);
  });

  it('seçilenleri şubeye yazar; azami verilmezse korunur, kritikten küçük kalırsa hiçbiri yazılmaz', async () => {
    const line = (name: string, criticalLevel: number, rest: object = {}) => ({ productId: p[name], branchId: k.A.branchId, criticalLevel, ...rest });
    await put(k.A, [line('Yok', 8), line('Az', 8)]).expect(400);
    expect((await advice()).counts.MISSING).toBe(1);
    await put(k.A, [line('Yok', 0)]).expect(400);
    await put(calisan, [line('Yok', 8)]).expect(403);
    await put(mudur, [line('Yok', 8)]).expect(403);
    expect((await advice(mudur)).items.map((i: any) => i.canEdit)).toEqual([false, false, false]);
    await put(k.B, [line('Yok', 8)], k.B).expect(404);
    expect((await put(k.A, [line('Yok', 8), line('Az', 8, { maxLevel: 22 })]).expect(200)).body).toEqual({ changed: 2 });
    expect(names(await advice())).toEqual([['HIGH', 'Çok']]);
    const levels = async () => (await k.api(k.A).get(`/stock/products/${p.Az}/branch-levels`).expect(200)).body.branches.find((b: any) => b.branchId === k.A.branchId);
    expect(await levels()).toMatchObject({ criticalLevel: 8, maxLevel: 22 });
    await put(k.A, [line('Az', 9)]).expect(200);
    expect(await levels()).toMatchObject({ criticalLevel: 9, maxLevel: 22 });
    expect(await k.izler('stock.branch_levels_set')).toHaveLength(3);
  });

  it('satışları stoktan düşmeyen şubeye karışmaz; tek şubeli işletmede ürün kartına yazar', async () => {
    await k.db.query(`UPDATE branches SET archived_at = now() WHERE business_id = $1 AND id <> $2`, [k.A.businessId, k.A.branchId]);
    await put(k.A, [{ productId: p['Çok'], branchId: k.A.branchId, criticalLevel: 8 }]).expect(200);
    const card = (await k.api(k.A).get(`/stock/products/${p['Çok']}/branch-levels`).expect(200)).body;
    expect(card.product.criticalLevel).toBe(8);
    expect(card.branches[0].criticalLevel).toBeNull();
    expect((await advice()).items).toEqual([]);
    await put(k.A, [{ productId: p['Çok'], branchId: k.A.branchId, criticalLevel: 100 }]).expect(200);
    expect((await advice()).items).toHaveLength(1);
    // Satışı var, stoktan düşülmemiş: kullanım eksik görünür.
    await k.db.query(
      `WITH src AS (INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Kasa', 'POS', now()) RETURNING id)
       INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, total, updated_at) SELECT gen_random_uuid(), $1, $2, $3, src.id, 'x', $4::date, $4::date, 1000, now() FROM src`,
      [k.A.accountId, k.A.businessId, k.A.branchId, ago(3)],
    );
    expect(await advice()).toMatchObject({ items: [], unknownBranches: [expect.any(String)] });
  });
});
