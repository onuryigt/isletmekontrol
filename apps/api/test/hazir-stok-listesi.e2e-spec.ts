/**
 * Hazır ürün listesi: haftalık bar listesi sayımı, siparişi, satın alma
 * talebini, şube talebini ve transferi kendi sırasıyla doldurur; arşivli ürün
 * gelmez, arşivden çıkınca yerine döner. Yetki ve hesap sınırı.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('hazır stok listeleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let unit: Record<string, string>;
  let sales: string;
  let depot: string;
  let other: string;
  let otherDepot: string;
  let list: string;
  let foreign: string;
  const p: Record<string, string> = {};
  const api = (x: SignedUp = A) => as(app, x.token, x.accountId);
  const names = (r: { lines: { productName: string }[] }) => r.lines.map((l) => l.productName);
  const get = async (id = list, q: object = {}, x: SignedUp = A) => (await api(x).get(`/stock/product-lists/${id}`).query(q).expect(200)).body;
  const save = (id: string, body: object, status = 200, x: SignedUp = A) => api(x).put(`/stock/product-lists/${id}`).send(body).expect(status);
  const create = (body: object, status = 201, x: SignedUp = A) => api(x).post('/stock/product-lists').send({ businessId: x.businessId, ...body }).expect(status);
  const archive = (id: string, on = true) => api().post(`/stock/products/${id}/${on ? 'archive' : 'restore'}`).expect(200);
  const person = async (name: string, permissions: string[], scope: string, units: object[]): Promise<SignedUp> => {
    await api().post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope })) }).expect(201);
    return { ...A, token: (await posKit(() => app, () => A).invite(name, units, name)).token };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Liste Kafe');
    B = await signup(app, 'Komşu Liste');
    for (const x of [A, B]) for (const m of ['STOCK', 'FINANCE']) await api(x).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    sales = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    depot = (await api().post('/stock/warehouses').send({ branchId: A.branchId, name: 'Bar dolabı' }).expect(201)).body.id;
    other = (await api().post('/businesses').send({ name: 'İkinci işletme' }).expect(201)).body.id;
    const otherBranch = (await api().post('/branches').send({ businessId: other, name: 'Öteki' }).expect(201)).body.id;
    otherDepot = (await api().post('/stock/warehouses').send({ branchId: otherBranch, name: 'Öteki depo' }).expect(201)).body.id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Bar' }).expect(201)).body.id;
    for (const name of ['Ayran', 'Bira', 'Cin', 'Demirhindi', 'Elma suyu']) p[name] = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: unit.kg }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: sales, lines: Object.values(p).map((productId) => ({ productId, quantity: 50, unitId: unit.kg, unitPrice: 1_000 })) }).expect(201);
    const r = await create({ name: ' Haftalık  bar ', note: 'Pazartesi', lines: [{ productId: p['Elma suyu'], quantity: 500, unitId: unit.g }, { productId: p.Cin }, { productId: p.Bira, quantity: 3 }, { productId: p.Ayran, quantity: 2 }] });
    expect(r.body).toMatchObject({ name: 'Haftalık bar', note: 'Pazartesi', archived: false, canManage: true });
    list = r.body.id;
    const cat = (await api(B).post('/stock/categories').send({ businessId: B.businessId, name: 'Bar' }).expect(201)).body.id;
    const bUnit = (await api(B).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const bCard = (await api(B).post('/stock/products').send({ businessId: B.businessId, categoryId: cat, name: 'Yabancı', unitId: bUnit }).expect(201)).body.id;
    p.yabanci = bCard;
    foreign = (await create({ name: 'Yabancı liste', lines: [{ productId: bCard }] }, 201, B)).body.id;
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('liste sırasıyla gelir; miktar yazıldığı birimle, eldeki miktar seçili depodan', async () => {
    const r = await get(list, { warehouseId: sales });
    expect(names(r)).toEqual(['Elma suyu', 'Cin', 'Bira', 'Ayran']);
    expect(r.lines[0]).toMatchObject({ quantity: 500, unit: 'g', stockUnit: 'kg', onHand: 50 });
    expect(r.lines[1]).toMatchObject({ quantity: null, unit: 'kg' });
    expect((await get()).lines[0].onHand).toBeNull();
    const all = (await api().get('/stock/product-lists').query({ businessId: A.businessId }).expect(200)).body;
    expect(all).toMatchObject({ canManage: true, maxLines: 200, items: [{ id: list, name: 'Haftalık bar', productCount: 4 }] });
  });

  it('sayımı, satın alma talebini, siparişi, şube talebini ve transferi aynı sırayla doldurur; arşivli ürün gelmez', async () => {
    await api().post('/stock/adjustments').send({ warehouseId: sales, productId: p.Cin, newQuantity: 0, reasonCode: (await api().get('/stock/meta').expect(200)).body.adjustReasons[0].key }).expect(200);
    await archive(p.Cin);
    const want = ['Elma suyu', 'Bira', 'Ayran'];
    const r = await get();
    expect(names(r)).toEqual(want);
    expect(r.hiddenProducts).toEqual([{ productId: p.Cin, productName: 'Cin' }]);
    const lines = r.lines.map((l: any) => ({ productId: l.productId, unitId: l.unitId, quantity: l.quantity }));
    const order = (rows: any[]) => rows.map((l) => Object.keys(p).find((n) => p[n] === (l.productId ?? l.product?.id)));

    const dry = (await api().post('/stock/counts').send({ warehouseIds: [sales], productListId: list, dryRun: true }).expect(201)).body;
    expect(dry.preview[0].lineCount).toBe(3);
    const opened = (await api().post('/stock/counts').send({ warehouseIds: [sales], productListId: list }).expect(201)).body;
    const count = (await api().get(`/stock/counts/${opened.created[0]}`).expect(200)).body;
    expect(names(count)).toEqual(want);
    expect(count.productList).toEqual({ id: list, name: 'Haftalık bar' });
    // Sonradan okutulan, listede olmayan ürün sona gelir.
    await api().post(`/stock/counts/${count.id}/entries`).send({ entries: [{ productId: p.Demirhindi, quantity: 1 }] }).expect(200);
    expect(names((await api().get(`/stock/counts/${count.id}`).expect(200)).body)).toEqual([...want, 'Demirhindi']);

    const transfer = (await api().post('/stock/transfers').send({ sourceWarehouseId: sales, targetWarehouseId: depot, lines }).expect(201)).body;
    expect(order((await api().get(`/stock/transfers/${transfer.id}`).expect(200)).body.lines)).toEqual(want);
    const supplierId = (await api().post('/finance/parties').send({ businessId: A.businessId, isSupplier: true, name: 'Bar Toptan' }).expect(201)).body.id;
    const bought = (await api().post('/purchasing/orders').send({ warehouseId: sales, supplierId, lines }).expect(201)).body;
    expect(order((await api().get(`/purchasing/orders/${bought.id}`).expect(200)).body.lines)).toEqual(want);
    const asked = (await api().post('/purchasing/requests').send({ warehouseId: sales, lines }).expect(201)).body;
    expect((await db.query('SELECT product_id FROM purchase_request_lines WHERE request_id = $1 ORDER BY sort_order', [asked.id])).rows.map((x) => x.product_id)).toEqual(want.map((n) => p[n]));

    await api().post('/stock/products/bulk-requestable').send({ ids: want.map((n) => p[n]), requestable: true }).expect(200);
    const wanted = (await api().post('/stock/product-requests').send({ warehouseId: depot, supplyWarehouseId: sales, lines }).expect(201)).body;
    expect((await db.query('SELECT product_id FROM stock_product_request_lines WHERE request_id = $1 ORDER BY sort_order', [wanted.id])).rows.map((x) => x.product_id)).toEqual(want.map((n) => p[n]));

    await archive(p.Cin, false);
    expect(names(await get())).toEqual(['Elma suyu', 'Cin', 'Bira', 'Ayran']);
  });

  it('açık karta yalnız eksikler, listenin sırasıyla sona eklenir; kategoriyle açılan kartın sırası değişmez', async () => {
    const r = (await api().post('/stock/counts').send({ warehouseIds: [sales], productListId: list }).expect(201)).body;
    expect(r.results[0]).toMatchObject({ outcome: 'ADDED', added: 1 });
    const at = names((await api().get(`/stock/counts/${r.results[0].countId}`).expect(200)).body);
    expect(at).toEqual(['Elma suyu', 'Bira', 'Ayran', 'Cin', 'Demirhindi']);
    const plain = (await api().post('/stock/counts').send({ warehouseIds: [depot] }).expect(201)).body.created[0];
    const card = (await api().get(`/stock/counts/${plain}`).expect(200)).body;
    expect(card.productList).toBeNull();
    expect(names(card)).toEqual(['Ayran', 'Bira', 'Cin', 'Demirhindi', 'Elma suyu']);
  });

  it('düzenleme listenin tamamını yazar, arşivdeki ürünün yerini korur', async () => {
    const id = (await create({ name: 'Düzen', lines: [{ productId: p.Ayran }, { productId: p.Demirhindi }, { productId: p.Bira }] })).body.id;
    await api().post('/stock/adjustments').send({ warehouseId: sales, productId: p.Demirhindi, newQuantity: 0, reasonCode: (await api().get('/stock/meta').expect(200)).body.adjustReasons[0].key }).expect(200);
    await archive(p.Demirhindi);
    await save(id, { name: 'Düzen', lines: [{ productId: p.Bira }, { productId: p.Ayran }, { productId: p.Cin }] });
    expect(names(await get(id))).toEqual(['Bira', 'Ayran', 'Cin']);
    await archive(p.Demirhindi, false);
    expect(names(await get(id))).toEqual(['Bira', 'Ayran', 'Demirhindi', 'Cin']);
  });

  it('hatalı satır, ad ve birim reddedilir', async () => {
    const lines = [{ productId: p.Bira }];
    await create({ name: 'haftalık BAR', lines }, 409);
    await create({ name: '   ', lines }, 400);
    await create({ name: 'Boş', lines: [] }, 400);
    await create({ name: 'Çift', lines: [...lines, ...lines] }, 400);
    await create({ name: 'Birim', lines: [{ productId: p.Bira, quantity: 1, unitId: unit.lt ?? unit.L ?? unit.adet }] }, 400);
    await create({ name: 'Eksi', lines: [{ productId: p.Bira, quantity: 0 }] }, 400);
    await create({ name: 'Kaçak', lines: [{ productId: p.yabanci }] }, 400);
    await create({ name: 'Uzun', lines: Array.from({ length: 201 }, () => lines[0]) }, 400);
    await api().post('/stock/counts').send({ warehouseIds: [sales], productListId: list, productIds: [p.Bira] }).expect(400);
    await api().post('/stock/counts').send({ warehouseIds: [otherDepot], productListId: list }).expect(400);
    await api().get(`/stock/product-lists/${list}`).query({ warehouseId: otherDepot }).expect(400);
  });

  it('arşivli liste sayım açmaz ve düzenlenmez, geri alınabilir', async () => {
    const id = (await create({ name: 'Eski', lines: [{ productId: p.Bira }] })).body.id;
    expect((await api().post(`/stock/product-lists/${id}/archive`).expect(200)).body.archived).toBe(true);
    await api().post('/stock/counts').send({ warehouseIds: [depot], productListId: id }).expect(400);
    await save(id, { name: 'Eski', lines: [{ productId: p.Bira }] }, 400);
    const ids = async (q: object) => (await api().get('/stock/product-lists').query({ businessId: A.businessId, ...q }).expect(200)).body.items.map((i: any) => i.id);
    expect(await ids({})).not.toContain(id);
    expect(await ids({ includeArchived: true })).toContain(id);
    await create({ name: 'Eski', lines: [{ productId: p.Bira }] });
    await api().post(`/stock/product-lists/${id}/restore`).expect(409);
  });

  it('başka hesap ve yetkisiz kişi', async () => {
    await api(B).get(`/stock/product-lists/${list}`).expect(404);
    await save(list, { name: 'x', lines: [{ productId: p.Bira }] }, 404, B);
    await api(B).post(`/stock/product-lists/${list}/archive`).expect(404);
    await api().post('/stock/counts').send({ warehouseIds: [depot], productListId: foreign }).expect(404);
    await api(B).get('/stock/product-lists').query({ businessId: A.businessId }).expect(404);

    // Yalnız sayan kişi listeyi kullanır ama düzenleyemez ve eldeki miktarı görmez.
    const counter = await person('Sayan', ['STOCK_COUNT'], 'BRANCH', [{ branchId: A.branchId }]);
    const seen = await get(list, { warehouseId: sales }, counter);
    expect(seen.canManage).toBe(false);
    expect(seen.lines.every((l: any) => l.onHand === null)).toBe(true);
    await save(list, { name: 'x', lines: [{ productId: p.Bira }] }, 403, counter);
    await create({ name: 'Yeni', lines: [{ productId: p.Bira }] }, 403, counter);
    // Şube kapsamlı yönetici işletmenin listesini değiştiremez.
    const branchManager = await person('Şube stokçusu', ['STOCK_VIEW', 'STOCK_MANAGE'], 'BRANCH', [{ branchId: A.branchId }]);
    await save(list, { name: 'x', lines: [{ productId: p.Bira }] }, 403, branchManager);
    // Öteki işletmenin kişisi bu işletmenin listesini açamaz.
    const outsider = await person('Öteki stokçu', ['STOCK_VIEW', 'STOCK_MANAGE'], 'BUSINESS', [{ businessId: other }]);
    await api(outsider).get(`/stock/product-lists/${list}`).expect(403);
    await api(outsider).get('/stock/product-lists').query({ businessId: A.businessId }).expect(403);
    await api(outsider).post(`/stock/product-lists/${list}/archive`).expect(403);
  });

  it('kartın birimi sonradan değişse de miktarın anlamı değişmez; tablolar hesaba kapalıdır', async () => {
    const categoryId = (await api().get('/stock/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    const card = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Nane', unitId: unit.g }).expect(201)).body.id;
    const id = (await create({ name: 'Birimli', lines: [{ productId: card, quantity: 250 }] })).body.id;
    await api().patch(`/stock/products/${card}`).send({ unitId: unit.kg }).expect(200);
    expect((await get(id)).lines[0]).toMatchObject({ quantity: 250, unit: 'g', stockUnit: 'kg' });
    const rls = await db.query(`SELECT relname, relrowsecurity AND relforcerowsecurity AS on FROM pg_class WHERE relname IN ('stock_product_lists', 'stock_product_list_lines')`);
    expect(rls.rows.map((r) => r.on)).toEqual([true, true]);
  });

  it('aynı adla aynı anda açılan iki listeden biri kalır; aynı anda düzenleme satır çoğaltmaz', async () => {
    const body = { businessId: A.businessId, name: 'Yarış', lines: [{ productId: p.Bira }] };
    const r = await Promise.all([api().post('/stock/product-lists').send(body), api().post('/stock/product-lists').send(body)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    const id = r.find((x) => x.status === 201)!.body.id;
    const edits = await Promise.all([[p.Bira, p.Cin], [p.Cin, p.Ayran]].map((ids) => api().put(`/stock/product-lists/${id}`).send({ name: 'Yarış', lines: ids.map((productId) => ({ productId })) })));
    expect(edits.map((x) => x.status)).toEqual([200, 200]);
    expect((await get(id)).lines).toHaveLength(2);
  });
});
