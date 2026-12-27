/**
 * Parçalama: bir üründen birçok ürün. Girdi düşer, parçalar girer, maliyet
 * parçalara dağılır, fire yazılır; geri alma hepsini eski hâline getirir.
 */
import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

describe('parçalama', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let unit: Record<string, string>;
  let depo: string;
  let soguk: string;
  let kuzu: string;
  let but: string;
  let pirzola: string;
  let kemik: string;
  let kelle: string;
  let tavuk: string;
  let tavukBut: string;
  let first: any;

  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const level = async (warehouseId: string, productId: string) =>
    (await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId])).rows[0]?.q ?? 0;
  const lastCost = async (productId: string) => {
    const v = (await db.query(`SELECT last_cost::float8 AS c FROM stock_products WHERE id = $1`, [productId])).rows[0].c;
    return v === null ? null : Math.round(v);
  };
  const cut = (over: object = {}, lines?: object[]) => ({
    sourceWarehouseId: depo,
    outputWarehouseId: soguk,
    productId: kuzu,
    quantity: 10,
    unitId: unit.kg,
    lines: lines ?? [
      { productId: but, quantity: 6, unitId: unit.kg },
      { productId: pirzola, quantity: 3000, unitId: unit.g },
    ],
    ...over,
  });
  const member = async (role: string, units: object[] = [{ businessId: A.businessId }]) => {
    const roles = await api().get('/roles').expect(200);
    const inv = await api().post('/invitations').send({ email: uniqueEmail('parca'), roleId: roles.body.find((r: any) => r.name === role).id, units }).expect(201);
    const acc = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: 'Deneme Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: acc.body.accessToken as string };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kasap Mutfak');
    B = await signup(app, 'Başka Kasap');
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    await as(app, B.token, B.accountId).put('/modules/STOCK').send({ enabled: true }).expect(200);
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    soguk = (await api().post('/stock/warehouses').send({ branchId: A.branchId, name: 'Soğuk Oda' }).expect(201)).body.id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Et' }).expect(201)).body.id;
    const product = async (name: string, abbr: string, extra: object = {}) =>
      (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: unit[abbr], type: 'RAW', ...extra }).expect(201)).body.id as string;
    kuzu = await product('Bütün kuzu', 'kg', { trackLots: true });
    but = await product('Kuzu but', 'kg', { trackLots: true, shelfLifeDays: 5 });
    pirzola = await product('Pirzola', 'kg');
    kemik = await product('Kemik', 'kg');
    kelle = await product('Kelle', 'adet');
    tavuk = await product('Bütün tavuk', 'adet');
    tavukBut = await product('Tavuk but', 'adet');
    await api()
      .post('/stock/entries')
      .send({ warehouseId: depo, lines: [{ productId: kuzu, quantity: 50, unitId: unit.kg, unitPrice: 45_000, lotNo: 'KUZU-1' }] })
      .expect(201);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('girdi düşer, parçalar öteki depoya girer; maliyet ağırlığa göre bölünür, fire yazılır', async () => {
    first = (await api().post('/production/cuttings').send(cut({ note: 'Sabah' })).expect(201)).body;
    expect(first).toMatchObject({
      no: 1, status: 'DONE', quantity: 10, unit: 'kg', totalCost: 450_000, costIncomplete: false, costHidden: false, canReverse: true,
      product: { name: 'Bütün kuzu' }, sourceWarehouse: { id: depo }, outputWarehouse: { id: soguk },
      waste: { quantity: 1, unit: 'kg', percent: 10 },
    });
    expect(first.lines).toMatchObject([
      { product: { name: 'Kuzu but' }, quantity: 6, unit: 'kg', yieldPercent: 60, cost: 300_000 },
      { product: { name: 'Pirzola' }, quantity: 3000, unit: 'g', yieldPercent: 30, cost: 150_000, lotNo: null },
    ]);
    expect(first.lines[0].lotNo).toMatch(/^P\d{8}-1$/);
    expect(await level(depo, kuzu)).toBe(40);
    expect(await level(soguk, but)).toBe(6);
    expect(await level(soguk, pirzola)).toBe(3);
    // Fire maliyeti parçalara biner: 450 liralık et 500 liraya çıkar.
    expect(await lastCost(but)).toBe(50_000);
    expect(await lastCost(pirzola)).toBe(50_000);
    const lot = (await db.query(`SELECT remaining::float8 AS r, expiry_date - business_date AS days FROM stock_lots l JOIN stock_cuttings c ON c.id = $2 WHERE l.product_id = $1`, [but, first.id])).rows[0];
    expect(lot).toEqual({ r: 6, days: 5 });
  });

  it('elle pay: 0 paylı kemik maliyet almaz, adetle sayılan parça da yazılabilir', async () => {
    const lines = [
      { productId: but, quantity: 5, unitId: unit.kg, costShareBp: 9_500 },
      { productId: kelle, quantity: 1, unitId: unit.adet, costShareBp: 500 },
      { productId: kemik, quantity: 2, unitId: unit.kg, costShareBp: 0 },
    ];
    const r = (await api().post('/production/cuttings').send(cut({}, lines)).expect(201)).body;
    expect(r).toMatchObject({ no: 2, waste: null });
    expect(r.lines.map((l: any) => [l.cost, l.costShareBp, l.yieldPercent])).toEqual([[427_500, 9_500, 50], [22_500, 500, null], [0, 0, 20]]);
    expect(await lastCost(kelle)).toBe(22_500);
    expect(await lastCost(kemik)).toBeNull();
  });

  it('hatalı kayıtlar reddedilir ve stok oynamaz', async () => {
    const before = await level(depo, kuzu);
    const code = async (body: object, status = 400) => (await api().post('/production/cuttings').send(body).expect(status)).body.code;
    const b = (quantity: number, over: object = {}) => ({ productId: but, quantity, unitId: unit.kg, ...over });
    expect(await code(cut({}, [b(11)]))).toBe('CUTTING_OUTPUT_EXCEEDS_INPUT');
    expect(await code(cut({}, [b(5), { productId: kelle, quantity: 1, unitId: unit.adet }]))).toBe('CUTTING_SHARES_NEEDED');
    expect(await code(cut({}, [b(5, { costShareBp: 5_000 }), { productId: kemik, quantity: 1, unitId: unit.kg }]))).toBe('CUTTING_SHARES_PARTIAL');
    expect(await code(cut({}, [b(5, { costShareBp: 5_000 })]))).toBe('CUTTING_SHARES_TOTAL');
    await code(cut({}, []));
    await code(cut({}, [b(1), b(2)]));
    await code(cut({}, [{ productId: kuzu, quantity: 1, unitId: unit.kg }]));
    await code(cut({}, [{ productId: randomUUID(), quantity: 1, unitId: unit.kg }]));
    // Depoda olandan fazlası: 409, hiçbir şey yazılmaz.
    await code(cut({ quantity: 500 }), 409);
    expect(await level(depo, kuzu)).toBe(before);
    expect((await db.query(`SELECT count(*)::int AS n FROM stock_cuttings WHERE account_id = $1`, [A.accountId])).rows[0].n).toBe(2);
  });

  it('yanıtı kaybolan istek ikinci kez yazılmaz; aynı kimlikle başka içerik reddedilir', async () => {
    const body = cut({ clientRequestId: randomUUID(), quantity: 2 }, [{ productId: pirzola, quantity: 1.5, unitId: unit.kg }]);
    const [x, y] = await Promise.all([api().post('/production/cuttings').send(body), api().post('/production/cuttings').send(body)]);
    expect([x.status, y.status]).toEqual([201, 201]);
    expect(x.body.id).toBe(y.body.id);
    expect([x.body.duplicate, y.body.duplicate].filter(Boolean)).toHaveLength(1);
    expect(await level(depo, kuzu)).toBe(28);
    const other = await api().post('/production/cuttings').send({ ...body, quantity: 3 }).expect(409);
    expect(other.body.code).toBe('REQUEST_ID_REUSED');
  });

  it('aynı anda gelen iki parçalama ayrı numara alır', async () => {
    const one = () => api().post('/production/cuttings').send(cut({ quantity: 1 }, [{ productId: kemik, quantity: 1, unitId: unit.kg }]));
    const made = await Promise.all([one(), one(), one()]);
    expect(made.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(made.map((r) => r.body.no).sort()).toEqual([4, 5, 6]);
  });

  it('daha yeni alış fiyatı eski günlü parçalamayla ezilmez', async () => {
    const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const now = await lastCost(pirzola);
    await api().post('/production/cuttings').send(cut({ quantity: 1, day }, [{ productId: pirzola, quantity: 0.25, unitId: unit.kg }])).expect(201);
    expect(await lastCost(pirzola)).toBe(now);
  });

  it('liste, ayrıntı ve verim özeti', async () => {
    const list = (await api().get('/production/cuttings').query({ businessId: A.businessId }).expect(200)).body;
    expect(list).toMatchObject({ total: 7, page: 1, canCreate: true });
    const only = (await api().get('/production/cuttings').query({ businessId: A.businessId, productId: but }).expect(200)).body;
    expect(only.total).toBe(0);
    expect((await api().get(`/production/cuttings/${first.id}`).expect(200)).body).toMatchObject({ id: first.id, note: 'Sabah' });
    await api().get(`/production/cuttings/${randomUUID()}`).expect(404);

    const y = (await api().get('/production/cuttings/yields').query({ businessId: A.businessId }).expect(200)).body;
    expect(y.items).toHaveLength(1);
    // Fire yalnız ölçülebilen kayıtlardan: (1 + 0,5 + 0 + 0 + 0 + 0,75) / (10 + 2 + 3 + 1).
    expect(y.items[0]).toMatchObject({ product: { name: 'Bütün kuzu' }, cuttings: 7, wastePercent: 14.06 });
    const piece = (name: string) => y.items[0].pieces.find((p: any) => p.product.name === name);
    expect(piece('Kuzu but')).toMatchObject({ cuttings: 2, yieldPercent: 55 });
    expect(piece('Kelle').yieldPercent).toBeNull();
  });

  it('geri çağırmada zincir parçalamadan çıkan partiyi ve parti takipsiz parçaları gösterir', async () => {
    const recall = (await api().post('/stock/recalls').send({ businessId: A.businessId, productId: kuzu, lotNo: 'KUZU-1', source: 'SUPPLIER', reason: 'Tedarikçi uyarısı' }).expect(201)).body;
    const chain = recall.productionChain;
    const lot = chain.lots.find((l: any) => l.lotNo === first.lines[0].lotNo);
    expect(lot).toMatchObject({ product: { name: 'Kuzu but' }, workOrders: [], cuttings: [{ id: first.id, no: 1 }] });
    expect(chain.untrackedPieces).toEqual(expect.arrayContaining([expect.objectContaining({ cutting: { id: first.id, no: 1 }, warehouseName: 'Soğuk Oda', product: expect.objectContaining({ name: 'Pirzola', unit: 'kg' }), quantity: 3 })]));
    // Geri çağrılan et parçalanamaz: ne seçilerek, ne kendiliğinden, ne de eksi stok onayıyla.
    const lotId = (await db.query(`SELECT id FROM stock_lots WHERE product_id = $1`, [kuzu])).rows[0].id;
    const lines = [{ productId: pirzola, quantity: 1, unitId: unit.kg }];
    for (const over of [{ lotId }, {}, { force: true }]) {
      const r = await api().post('/production/cuttings').send(cut({ quantity: 1, ...over }, lines)).expect(409);
      expect(r.body.code).toBe('LOT_BLOCKED');
    }
    await db.query(`UPDATE stock_lots SET recall_id = NULL WHERE account_id = $1`, [A.accountId]);
    await db.query(`UPDATE stock_lots SET quarantined_at = now() WHERE id = $1`, [lotId]);
    expect((await api().post('/production/cuttings').send(cut({ quantity: 1 }, lines)).expect(409)).body.code).toBe('LOT_BLOCKED');
    await db.query(`UPDATE stock_lots SET quarantined_at = NULL WHERE id = $1`, [lotId]);
    const ok = (await api().post('/production/cuttings').send(cut({ quantity: 1, lotId }, lines)).expect(201)).body;
    await api().post(`/production/cuttings/${ok.id}/reverse`).send({ reason: 'Deneme' }).expect(200);
  });

  it('yetki: personel kaydedemez, üretim yetkilisi maliyet görmez ve geri alamaz; başka hesap göremez', async () => {
    const staff = await member('Personel');
    await api(staff).post('/production/cuttings').send(cut()).expect(403);
    await api(staff).get(`/production/cuttings/${first.id}`).expect(403);
    await api().post('/roles').send({ name: 'Kasap', permissions: [{ permission: 'PRODUCTION_MANAGE', scope: 'BUSINESS' }] }).expect(201);
    const butcher = await member('Kasap');
    const mine = (await api(butcher).post('/production/cuttings').send(cut({ quantity: 1 }, [{ productId: pirzola, quantity: 1, unitId: unit.kg }])).expect(201)).body;
    expect(mine).toMatchObject({ totalCost: null, costHidden: true, canReverse: false, createdByName: 'Deneme Kişi' });
    expect(mine.lines[0].cost).toBeNull();
    await api(butcher).post(`/production/cuttings/${mine.id}/reverse`).send({ reason: 'deneme' }).expect(403);
    await api(butcher).post('/production/cuttings').send(cut({ quantity: 500, force: true })).expect(403);
    const other = as(app, B.token, B.accountId);
    await other.get(`/production/cuttings/${first.id}`).expect(404);
    await other.post(`/production/cuttings/${first.id}/reverse`).send({ reason: 'deneme' }).expect(404);
    expect([400, 403, 404]).toContain((await other.post('/production/cuttings').send(cut())).status);
  });

  it('geri alma her şeyi eski partisine döndürür; ikinci kez alınmaz, kullanılmış parça engeller', async () => {
    const before = [await level(depo, kuzu), await level(soguk, but), await level(soguk, pirzola)];
    const r = (await api().post(`/production/cuttings/${first.id}/reverse`).send({ reason: 'Yanlış tartı' }).expect(200)).body;
    expect(r).toMatchObject({ status: 'REVERSED', canReverse: false, reversed: { reason: 'Yanlış tartı' } });
    expect([await level(depo, kuzu), await level(soguk, but), await level(soguk, pirzola)]).toEqual([before[0] + 10, before[1] - 6, before[2] - 3]);
    expect((await db.query(`SELECT remaining::float8 AS r FROM stock_lots WHERE product_id = $1 AND lot_no = $2`, [but, first.lines[0].lotNo])).rows[0].r).toBe(0);
    expect((await db.query(`SELECT SUM(remaining)::float8 AS r FROM stock_lots WHERE product_id = $1`, [kuzu])).rows[0].r).toBe(before[0] + 10);
    const again = await api().post(`/production/cuttings/${first.id}/reverse`).send({ reason: 'Bir daha' }).expect(409);
    expect(again.body.code).toBe('CUTTING_REVERSED');

    // Kellesi kullanılan parçalama geri alınamaz ve girdi de geri dönmez.
    const second = (await api().get('/production/cuttings').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.no === 2);
    await db.query(`UPDATE stock_levels SET quantity = 0 WHERE warehouse_id = $1 AND product_id = $2`, [soguk, kelle]);
    const kuzuNow = await level(depo, kuzu);
    await api().post(`/production/cuttings/${second.id}/reverse`).send({ reason: 'Olmaz' }).expect(409);
    expect(await level(depo, kuzu)).toBe(kuzuNow);
    const audits = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'production.cutting%' GROUP BY 1 ORDER BY 1`, [A.accountId]);
    expect(audits.rows.map((x) => x.action)).toEqual(['production.cutting_recorded', 'production.cutting_reversed']);
  });

  it('kullanılmış partili parça geri almayı durdurur, başka parçalamanın malı düşülmez', async () => {
    const make = async () => (await api().post('/production/cuttings').send(cut({ quantity: 2 }, [{ productId: but, quantity: 1, unitId: unit.kg, lotNo: '  ' }])).expect(201)).body;
    const [x, y] = [await make(), await make()];
    // Boş yazılan parti numarası yazılmamış sayılır.
    expect(x.lines[0].lotNo).toBe(`${x.lines[0].lotNo.split('-')[0]}-${x.no}`);
    const lot = async (no: string) => (await db.query(`SELECT id, remaining::float8 AS r FROM stock_lots WHERE product_id = $1 AND lot_no = $2`, [but, no])).rows[0];
    const xLot = await lot(x.lines[0].lotNo);
    // Yarısı başka işte kullanıldı: partinin kalanı azalır, deponun toplamı hâlâ yeter.
    await db.query(`UPDATE stock_lots SET remaining = remaining - 0.5 WHERE id = $1`, [xLot.id]);
    const before = await level(depo, kuzu);
    expect((await api().post(`/production/cuttings/${x.id}/reverse`).send({ reason: 'Olmaz' }).expect(409)).body.code).toBe('PRODUCED_LOT_USED');
    expect([await level(depo, kuzu), (await lot(y.lines[0].lotNo)).r]).toEqual([before, 1]);
    await db.query(`UPDATE stock_lots SET remaining = remaining + 0.5 WHERE id = $1`, [xLot.id]);
    await api().post(`/production/cuttings/${x.id}/reverse`).send({ reason: 'Oldu' }).expect(200);
    expect((await lot(y.lines[0].lotNo)).r).toBe(1);
  });

  it('adetle sayılan ürün parçalanır: pay ister, fire ve verim yüzdesi göstermez; fiyatı bilinmeyen ürün 0 lira göstermez', async () => {
    const lines = (a: number | null, b: number | null) => [
      { productId: pirzola, quantity: 1.2, unitId: unit.kg, costShareBp: a },
      { productId: tavukBut, quantity: 2, unitId: unit.adet, costShareBp: b },
    ];
    const body = (a: number | null, b: number | null) => cut({ productId: tavuk, quantity: 1, unitId: unit.adet, force: true }, lines(a, b));
    expect((await api().post('/production/cuttings').send(body(null, null)).expect(400)).body.code).toBe('CUTTING_SHARES_NEEDED');
    const cost = await lastCost(pirzola);
    const r = (await api().post('/production/cuttings').send(body(7_000, 3_000)).expect(201)).body;
    expect(r).toMatchObject({ waste: null, costIncomplete: true, totalCost: null });
    expect(r.lines.map((l: any) => [l.yieldPercent, l.cost])).toEqual([[null, null], [null, null]]);
    // `force` eksi stokla yazar; fiyatı bilinmeyen üründen parçaya fiyat gelmez.
    expect(await level(depo, tavuk)).toBe(-1);
    expect([await lastCost(pirzola), await lastCost(tavukBut)]).toEqual([cost, null]);
  });

  it('parçalar başka şubeye girince iki şubede de yetki aranır; arşivdeki depoya geri alınmaz', async () => {
    const branchId = (await api().post('/branches').send({ businessId: A.businessId, name: 'Sahil' }).expect(201)).body.id;
    const gizli = (await api().post('/stock/warehouses').send({ branchId, name: 'Gizli Depo' }).expect(201)).body.id;
    const r = (await api().post('/production/cuttings').send(cut({ quantity: 1, outputWarehouseId: gizli }, [{ productId: pirzola, quantity: 1, unitId: unit.kg }])).expect(201)).body;
    expect(r).toMatchObject({ branch: { id: A.branchId }, outputBranch: { id: branchId, name: 'Sahil' } });
    await api().post('/roles').send({ name: 'Onaycı', permissions: ['PRODUCTION_MANAGE', 'PRODUCTION_APPROVE'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    const approver = await member('Onaycı', [{ branchId: A.branchId }]);
    expect((await api(approver).get(`/production/cuttings/${r.id}`).expect(200)).body.canReverse).toBe(false);
    const no = await api(approver).post(`/production/cuttings/${r.id}/reverse`).send({ reason: 'deneme' });
    expect([403, 404]).toContain(no.status);
    expect(await level(gizli, pirzola)).toBe(1);
    await db.query(`UPDATE stock_warehouses SET archived_at = now() WHERE id = $1`, [gizli]);
    expect((await api().post(`/production/cuttings/${r.id}/reverse`).send({ reason: 'deneme' }).expect(409)).body.code).toBe('WAREHOUSE_ARCHIVED');
    await db.query(`UPDATE stock_warehouses SET archived_at = NULL WHERE id = $1`, [gizli]);
    await api().post(`/production/cuttings/${r.id}/reverse`).send({ reason: 'deneme' }).expect(200);
    expect(await level(gizli, pirzola)).toBe(0);
  });
});
