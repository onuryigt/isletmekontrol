/** Elle stok girişinde alışılmış mal: iptal ve arşiv dışarıda, depo sınırı, yetki, hesap ayrımı. */
import { merkezKit, type MerkezKit } from './merkez-kit';

const day = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() - back * 86_400_000));

describe('girişte alışılmış mal', () => {
  let k: MerkezKit;
  let depo: string;
  let depo2: string;
  let kg: string;
  let g: string;
  let un: string;
  let tuz: string;
  const usual = async (warehouseId = depo) => (await k.api(k.A).get('/stock/entries/usual').query({ warehouseId }).expect(200)).body;
  const enter = async (back: number, lines: object[], supplierName: string | null = 'Güven Toptan', warehouseId = depo) =>
    (await k.api(k.A).post('/stock/entries').send({ warehouseId, entryDate: day(back), supplierName, lines, confirmPriceDeviation: true }).expect(201)).body.id as string;

  beforeAll(async () => {
    k = await merkezKit('Alışılmış Mal');
    await k.api(k.A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const wh = async (branchId: string, name: string) => (await k.api(k.A).post('/stock/warehouses').send({ branchId, name }).expect(201)).body.id as string;
    depo = await wh(k.A.branchId, 'Depo 1');
    depo2 = await wh(k.sube2, 'Depo 2');
    const units = (await k.api(k.A).get('/stock/units').expect(200)).body;
    const list = (units.items ?? units) as { id: string; abbreviation: string }[];
    kg = list.find((u) => u.abbreviation === 'kg')!.id;
    g = list.find((u) => u.abbreviation === 'g')!.id;
    const categoryId = (await k.api(k.A).post('/stock/categories').send({ businessId: k.A.businessId, name: 'Kuru' }).expect(201)).body.id;
    const card = async (name: string) => (await k.api(k.A).post('/stock/products').send({ businessId: k.A.businessId, categoryId, name, unitId: g, type: 'RAW' }).expect(201)).body.id as string;
    un = await card('Un');
    tuz = await card('Tuz');
  }, 60_000);
  afterAll(() => k.kapat());

  it('girilen birimle ortadaki miktarı önerir; aralık stok birimiyledir', async () => {
    for (const [back, q] of [[20, 10], [15, 12], [10, 11], [5, 30]]) await enter(back, [{ productId: un, quantity: q, unitId: kg, unitPrice: 2000 }, ...(back > 9 ? [{ productId: tuz, quantity: 2, unitId: kg }] : [])]);
    const cancelled = await enter(2, [{ productId: un, quantity: 900, unitId: kg }]);
    await k.api(k.A).post(`/stock/entries/${cancelled}/cancel`).send({ reason: 'Yanlış miktar' }).expect(200);
    await enter(3, [{ productId: un, quantity: 500, unitId: kg }], 'Güven Toptan', depo2);
    const r = await usual();
    expect(r.suppliers).toEqual([{ name: 'Güven Toptan', deliveries: 4, lastDay: day(5), items: [{ productId: un, seen: 4, unitId: kg, quantity: 11, lastDay: day(5) }, { productId: tuz, seen: 3, unitId: kg, quantity: 2, lastDay: day(10) }] }]);
    expect(r.ranges).toEqual([{ productId: un, low: 10_000, high: 30_000, count: 4 }]);
    expect(JSON.stringify(r)).not.toMatch(/price|cost/i);
    expect((await usual(depo2)).suppliers).toEqual([]);
  });

  it('arşivlenen birim önerilmez; miktar stok birimine çevrilir', async () => {
    const cuval = (await k.api(k.A).post('/stock/units').send({ name: 'Çuval', abbreviation: 'çvl', family: 'WEIGHT', ratio: 25_000 }).expect(201)).body.id;
    for (const back of [8, 6]) await enter(back, [{ productId: un, quantity: 2, unitId: cuval }], 'Değirmen');
    const of = async () => (await usual()).suppliers.find((s: { name: string }) => s.name === 'Değirmen').items[0];
    expect(await of()).toMatchObject({ unitId: cuval, quantity: 2 });
    await k.db.query('UPDATE stock_units SET archived_at = now() WHERE id = $1', [cuval]);
    expect(await of()).toMatchObject({ unitId: g, quantity: 50_000 });
  });

  it('arşivdeki ürün önerilmez', async () => {
    await k.db.query(`UPDATE stock_products SET archived_at = now() WHERE id = $1`, [tuz]);
    expect((await usual()).suppliers[0].items.map((i: { productId: string }) => i.productId)).toEqual([un]);
  });

  it('giriş yetkisi olmayan, öteki şubenin müdürü ve komşu hesap göremez', async () => {
    const p = await k.davet('Personel', 'Ali Kaya', [{ branchId: k.A.branchId }]);
    await k.api(p).get('/stock/entries/usual').query({ warehouseId: depo }).expect(403);
    const m = await k.davet('Şube Müdürü', 'Öteki Müdür', [{ branchId: k.sube2 }]);
    const other = await k.api(m).get('/stock/entries/usual').query({ warehouseId: depo });
    expect([403, 404]).toContain(other.status);
    await k.api(m).get('/stock/entries/usual').query({ warehouseId: depo2 }).expect(200);
    await k.api(k.B, k.B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await k.api(k.B, k.B).get('/stock/entries/usual').query({ warehouseId: depo }).expect(404);
    await k.api(k.A).get('/stock/entries/usual').query({ warehouseId: 'x' }).expect(400);
  });
});
