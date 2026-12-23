/**
 * Malzeme maliyeti, stok değerini göremeyene satış dışındaki ekranlardan da
 * sızmaz: stok girişi, fiyat sapması uyarısı, depo transferi ve teslim farkı,
 * ürün seçici, stok sıfırlama, üretim reçetesi onayı, günlük finans özeti,
 * ay kapanışı ve işlem geçmişi. Kişinin asıl işi (giriş, transfer, onay,
 * rapor) açık kalır; stok yetkisi olan her şeyi eskisi gibi görür.
 */
import { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';
import request from 'supertest';

import { createTestApp, signup, SignedUp } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
/** Alış fiyatı 39,17 TL; üç adet 117,51 TL. */
const LEAK = /3917|39[.,]17|11751|117[.,]51/;

describe('malzeme maliyeti stok, üretim, finans ve işlem geçmişinde yetkiye bağlıdır', () => {
  let app: INestApplication;
  let A: SignedUp;
  /** Giriş, transfer ve sayım düzeltme yapar; stok değerini görmez. */
  let mover: Person;
  /** Aynı işler, yalnız ilk şubede stok değerini görür. */
  let partial: Person;
  let finance: Person;
  let approver: Person;
  let auditor: Person;
  /** Hepsi ve bütün şubelerde stok değeri. */
  let viewer: Person;
  let branch2: string;
  let business2: string;
  let depo1: string;
  let depo2: string;
  let adet: string;
  let et: string;
  let entryId: string;
  let transferId: string;
  let recipeId: string;
  const { api, invite } = posKit(() => app, () => A);

  const binary = (r: request.Test) => r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
  const get = async (who: { token: string }, url: string, q: object = {}) => (await api(who).get(url).query(q).expect(200)).body;
  const csv = async (who: { token: string }, url: string, q: object = {}) => (await api(who).get(url).query({ format: 'csv', ...q }).expect(200)).text;

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Maliyetli Depo');
    for (const m of ['STOCK', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    business2 = (await api(A).post('/businesses').send({ name: 'İkinci işletme' }).expect(201)).body.id;
    await api(A).post('/branches').send({ businessId: business2, name: 'Moda' }).expect(201);

    const biz = (...ps: string[]) => ps.map((permission) => ({ permission, scope: 'BUSINESS' }));
    const move = ['STOCK_ENTRY', 'STOCK_TRANSFER', 'STOCK_ADJUST'];
    const role = (name: string, permissions: object[]) => api(A).post('/roles').send({ name, permissions }).expect(201);
    await role('Depocu', biz(...move));
    await role('Kısmi depocu', [...move.map((permission) => ({ permission, scope: 'ACCOUNT' })), { permission: 'STOCK_VIEW', scope: 'BRANCH' }]);
    await role('Finansçı', biz('FINANCE_VIEW'));
    await role('Üretim onayı', biz('PRODUCTION_APPROVE'));
    await role('Denetleyen', [{ permission: 'AUDIT_VIEW', scope: 'ACCOUNT' }]);
    await role('Hepsi', [...biz(...move, 'FINANCE_VIEW', 'PRODUCTION_APPROVE'), { permission: 'STOCK_VIEW', scope: 'ACCOUNT' }, { permission: 'AUDIT_VIEW', scope: 'ACCOUNT' }]);
    const unit = [{ businessId: A.businessId }];
    mover = await invite('Depocu', unit, 'Deniz Depo');
    partial = await invite('Kısmi depocu', [{ branchId: A.branchId }], 'Kaan Kısmi');
    finance = await invite('Finansçı', unit, 'Filiz Finans');
    approver = await invite('Üretim onayı', unit, 'Onur Onay');
    auditor = await invite('Denetleyen', unit, 'Derya Denetim');
    viewer = await invite('Hepsi', unit, 'Gül Gören');

    adet = (await get(A, '/stock/units')).items.find((u: any) => u.abbreviation === 'adet').id;
    const warehouses = (await get(A, '/stock/warehouses')).items;
    depo1 = warehouses.find((w: any) => w.branchId === A.branchId).id;
    depo2 = warehouses.find((w: any) => w.branchId === branch2).id;
    const card = async (businessId: string, name: string, type: string) => {
      const categoryId = (await api(A).post('/stock/categories').send({ businessId, name: `${name} grubu` }).expect(201)).body.id;
      return (await api(A).post('/stock/products').send({ businessId, categoryId, name, unitId: adet, type }).expect(201)).body.id as string;
    };
    et = await card(A.businessId, 'Et', 'RAW');
    const et2 = await card(business2, 'Et', 'RAW');
    await api(A).post(`/stock/products/${et2}/costs`).send({ unitId: adet, unitCost: 3_917 }).expect(201);
    entryId = (await api(A).post('/stock/entries').send({ warehouseId: depo1, lines: [{ productId: et, quantity: 30, unitId: adet, unitPrice: 3_917 }] }).expect(201)).body.id;

    // Üç adet gider, ikisi gelir: biri yolda kayıp.
    const t = (await api(A).post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, lines: [{ productId: et, quantity: 3, unitId: adet }] }).expect(201)).body;
    transferId = t.id;
    expect(t.lines[0].unitPrice).toBe(3_917);
    await api(A).post(`/stock/transfers/${t.id}/receive`).send({ lines: [{ lineId: t.lines[0].id, receivedQuantity: 2, reason: 'SHORT' }], shortageAction: 'WRITE_OFF' }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });

    const reasonId = (await get(A, '/stock/waste-reasons', { businessId: A.businessId })).items[0].id;
    await api(A).post('/stock/wastes').send({ warehouseId: depo1, lines: [{ productId: et, quantity: 3, unitId: adet, reasonId }] }).expect(201);

    const kofte = await card(A.businessId, 'Köfte', 'SEMI');
    recipeId = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: kofte, yieldQuantity: 1, explodeOnSale: false, lines: [{ productId: et, quantity: 1, unitId: adet }] }).expect(201)).body.id;
    await api(A).post(`/production/recipes/${recipeId}/versions`).send({ yieldQuantity: 1, lines: [{ productId: et, quantity: 3, unitId: adet }], note: 'Et arttı' }).expect(201);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('stok girişi: liste, toplam, ayrıntı ve dosyada fiyat yok; giriş yapılabilir', async () => {
    expect((await get(viewer, '/stock/entries')).items[0]).toMatchObject({ unitPrice: 3_917, lineTotal: 117_510, baseCost: 3_917 });
    const list = await get(mover, '/stock/entries');
    expect(list.items[0]).toMatchObject({ productName: 'Et', quantity: 30, unitPrice: null, lineTotal: null, baseCost: null, previousCost: null });
    expect(list.total).toMatchObject({ lineCount: 1, amount: null });
    const detail = await get(mover, `/stock/entries/${entryId}`);
    expect(detail).toMatchObject({ totalAmount: null, lines: [{ quantity: 30, unitPrice: null, lineTotal: null, baseCost: null, previousCost: null }] });
    expect(await csv(viewer, '/stock/entries/export')).toMatch(/Birim fiyat[\s\S]*39[.,]17/);
    const file = await csv(mover, '/stock/entries/export');
    expect(file).toContain('Et');
    expect(file).not.toMatch(/39[.,]17|Birim fiyat|Tutar/);
    // Kısmi yetki: satır görünür, bütün şubelerin toplamı görünmez.
    const some = await get(partial, '/stock/entries');
    expect(some.items[0].unitPrice).toBe(3_917);
    expect(some.total.amount).toBeNull();
    expect((await get(partial, '/stock/entries', { branchId: A.branchId })).total.amount).toBe(117_510);
  });

  it('fiyat sapması uyarısı son alış fiyatını ve onu ele veren yüzdeyi söylemez', async () => {
    const body = { warehouseId: depo1, lines: [{ productId: et, quantity: 1, unitId: adet, unitPrice: 9_000 }] };
    const open = (await api(viewer).post('/stock/entries').send(body).expect(409)).body;
    expect(open).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [{ lastCost: 3_917 }] });
    const shut = (await api(mover).post('/stock/entries').send(body).expect(409)).body;
    expect(shut).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [{ name: 'Et', lastCost: null, pct: null }] });
    expect(JSON.stringify(shut)).not.toMatch(LEAK);
  });

  it('ürün seçici son alış fiyatını yalnız o işletmede stok değeri görene verir', async () => {
    const cost = async (who: { token: string }, businessId: string) => (await get(who, '/stock/products/lookup', { businessId })).items.find((p: any) => p.name === 'Et').lastCost;
    expect(await cost(viewer, A.businessId)).toBe(3_917);
    expect(await cost(mover, A.businessId)).toBeNull();
    expect(await cost(partial, A.businessId)).toBe(3_917);
    expect(await cost(partial, business2)).toBeNull();
  });

  it('transfer ve teslim farkı: tutarlar boş, tutanakta değer sütunu yok', async () => {
    expect(await get(viewer, `/stock/transfers/${transferId}`)).toMatchObject({ totalAmount: 11_751, lines: [{ unitPrice: 3_917, lossAmount: 3_917 }] });
    const d = await get(mover, `/stock/transfers/${transferId}`);
    expect(d).toMatchObject({ totalAmount: null, hasDifference: true, lines: [{ quantity: 3, unitPrice: null, lineTotal: null, baseCost: null, lossAmount: null }] });
    const list = await get(mover, '/stock/transfers', { groupByProduct: true });
    expect(list).toMatchObject({ items: [{ totalAmount: null }], groups: [{ productName: 'Et', quantity: 3, amount: null }], total: { count: 1, amount: null } });
    expect(JSON.stringify([d, list])).not.toMatch(LEAK);
    expect((await get(viewer, '/stock/transfers', { groupByProduct: true })).total.amount).toBe(11_751);
    // Gönderen şubede yetkili olan kendi transferinin tutarını görür.
    expect((await get(partial, `/stock/transfers/${transferId}`)).totalAmount).toBe(11_751);

    const diff = await get(mover, '/stock/transfer-differences');
    expect(diff).toMatchObject({ items: [{ difference: -1, lossAmount: null }], total: { short: 1, lossAmount: null } });
    expect((await get(viewer, '/stock/transfer-differences')).total.lossAmount).toBe(3_917);
    for (const url of ['/stock/transfers/export', '/stock/transfer-differences/export']) {
      expect(await csv(viewer, url)).toMatch(/39[.,]17/);
      expect(await csv(mover, url)).not.toMatch(/39[.,]17|117[.,]51|Birim fiyat|Tutar|Kayıp değeri/);
    }
    const pdf = async (who: { token: string }) => ((await binary(api(who).get(`/stock/transfers/${transferId}/difference-note`)).expect(200)).body as Buffer).length;
    expect(await pdf(mover)).toBeLessThan(await pdf(viewer));
  });

  it('fiyatı görmeyen kişi transferi düzeltince kayıtlı fiyat son alış fiyatına dönmez', async () => {
    const t = (await api(A).post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, lines: [{ productId: et, quantity: 1, unitId: adet, unitPrice: 5_000 }] }).expect(201)).body;
    const edited = (await api(mover).put(`/stock/transfers/${t.id}`).send({ lines: [{ productId: et, quantity: 2, unitId: adet, unitPrice: null }] }).expect(200)).body;
    expect(edited).toMatchObject({ totalAmount: null, lines: [{ quantity: 2, unitPrice: null }] });
    expect(await get(A, `/stock/transfers/${t.id}`)).toMatchObject({ totalAmount: 10_000, lines: [{ unitPrice: 5_000 }] });
    // Fiyatı gören için boş fiyat eskisi gibi son alış fiyatıdır.
    expect((await api(viewer).put(`/stock/transfers/${t.id}`).send({ lines: [{ productId: et, quantity: 2, unitId: adet, unitPrice: null }] }).expect(200)).body.lines[0].unitPrice).toBe(3_917);
    await api(A).post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Deneme' }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
  });

  it('üretim onayı: yetkisiz onaylayan yüzdeyi ve not gereğini görür, tutarı görmez', async () => {
    const pending = async (who: { token: string }) => (await get(who, `/production/recipes/${recipeId}/versions`)).items.find((v: any) => v.status === 'PENDING');
    expect((await pending(viewer)).cost).toMatchObject({ current: 3_917, proposed: 11_751, diff: 7_834, pct: 200, noteRequired: true });
    const v = await pending(approver);
    expect(v.canDecide).toBe(true);
    expect(v.cost).toMatchObject({ current: null, proposed: null, diff: null, pct: 200, noteRequired: true });
    const refused = (await api(approver).post(`/production/versions/${v.id}/approve`).send({}).expect(400)).body;
    expect(refused.code).toBe('COST_NOTE_REQUIRED');
    expect(JSON.stringify(refused)).not.toMatch(LEAK);
    await api(approver).post(`/production/versions/${v.id}/approve`).send({ note: 'Uygun' }).expect(201);
  });

  it('günlük finans özeti: zayi maliyeti kapalı stok modülündeki gibi gizlenir', async () => {
    const q = { businessId: A.businessId, from: day(), to: day() };
    const full = await get(viewer, '/finance/reports/daily', q);
    expect(full).toMatchObject({ wasteIncluded: true, total: { wasteCost: 11_751, wasteCount: 1 } });
    const r = await get(finance, '/finance/reports/daily', q);
    expect(r).toMatchObject({ wasteIncluded: false, total: { wasteCost: null, wasteRatioPct: null } });
    expect(r.total.revenue).toBe(full.total.revenue);
    expect(JSON.stringify(r)).not.toMatch(LEAK);
    expect(await csv(viewer, '/finance/reports/daily/export', q)).toContain('Fire maliyeti');
    expect(await csv(finance, '/finance/reports/daily/export', q)).not.toContain('Fire maliyeti');
    const one = { branchId: A.branchId, businessDate: day() };
    expect((await get(viewer, '/finance/reports/daily/day', one)).waste.total).toBe(11_751);
    expect((await get(finance, '/finance/reports/daily/day', one)).waste).toBeNull();
  });

  it('ay kapanışı: toplamlar durur, ürün ürün maliyet listeleri yalnız yetkiliye', async () => {
    const q = { businessId: A.businessId, period: day().slice(0, 7) };
    const full = await get(viewer, '/accounting/periods/preview', q);
    expect(full.snapshot.topProducts[0]).toMatchObject({ name: 'Et', unitCost: 3_917 });
    const r = await get(finance, '/accounting/periods/preview', q);
    expect(r).toMatchObject({ closing: full.closing, waste: full.waste, snapshot: { topProducts: [], topCogs: [], byBranch: full.snapshot.byBranch, journal: full.snapshot.journal } });
  });

  it('stok sıfırlama ve işlem geçmişi maliyeti söylemez', async () => {
    expect((await api(mover).post('/stock/reset').send({ warehouseId: depo2, confirm: 'SIFIRLA', reason: 'Depo boşaldı' }).expect((x) => { if (x.status >= 300) throw new Error(JSON.stringify(x.body)); })).body).toMatchObject({ productCount: 1, valueBefore: null });
    const of = async (who: { token: string }, action: string) => (await get(who, '/audit-trail', { action })).items[0].meta;
    expect(await of(viewer, 'stock.entry_created')).toMatchObject({ totalAmount: 117_510 });
    expect(await of(viewer, 'production.version_approved')).toMatchObject({ unitCostAfter: 11_751 });
    for (const action of ['stock.', 'production.']) {
      const items = (await get(auditor, '/audit-trail', { action })).items;
      expect(items.length).toBeGreaterThan(1);
      expect(JSON.stringify(items.map((i: any) => i.meta))).not.toMatch(/3917|11751|117510|"(unitCost\w*|totalAmount|valueBefore|previousCost)"/);
    }
    // Miktar ve ad kalır.
    expect(await of(auditor, 'stock.entry_created')).toMatchObject({ lineCount: 1, branchId: A.branchId });
    expect(await csv(viewer, '/audit-trail/export')).toMatch(/unitCostAfter/);
    expect(await csv(auditor, '/audit-trail/export')).not.toMatch(/unitCost|totalAmount|valueBefore/);
    const book = (await binary(api(auditor).get('/audit-trail/export').query({ format: 'xlsx' })).expect(200)).body as Buffer;
    expect(Object.values(unzipSync(new Uint8Array(book))).map((x) => Buffer.from(x).toString('utf8')).join()).not.toMatch(/unitCost|totalAmount/);
  });

  it('sipariş teslimindeki fiyat uyarısı son alış fiyatını söylemez; işlem geçmişinde sapma listesi gizlidir', async () => {
    const supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kasap Toptan', isSupplier: true }).expect(201)).body.id;
    const order = (await api(A).post('/purchasing/orders').send({ warehouseId: depo1, supplierId, lines: [{ productId: et, unitId: adet, quantity: 2, unitPrice: 9_000 }] }).expect(201)).body;
    await api(A).post(`/purchasing/orders/${order.id}/approve`).expect(201);
    const receive = (who: { token: string }, extra: object = {}) => api(who).post(`/purchasing/orders/${order.id}/receipts`).send({ lines: [{ orderLineId: order.lines[0].id, quantity: 1 }], ...extra });
    expect((await receive(viewer).expect(409)).body).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [{ name: 'Et', lastCost: 3_917 }] });
    const shut = (await receive(mover).expect(409)).body;
    expect(shut).toMatchObject({ code: 'PRICE_DEVIATION', deviations: [{ name: 'Et', lastCost: null, pct: null }] });
    expect(JSON.stringify(shut)).not.toMatch(LEAK);

    await receive(mover, { confirmPriceDeviation: true }).expect(201);
    const meta = async (who: { token: string }) => (await get(who, '/audit-trail', { action: 'purchase.received' })).items[0].meta;
    expect((await meta(viewer)).priceDeviations).toEqual([expect.objectContaining({ name: 'Et', lastCost: 3_917 })]);
    const hidden = await meta(auditor);
    expect(hidden).toMatchObject({ lineCount: 1, priceChanged: expect.anything() });
    expect(hidden).not.toHaveProperty('priceDeviations');
    expect(JSON.stringify(hidden)).not.toMatch(LEAK);
  });

  it('transfer düzeltmesinin önceki ve sonraki tutarı işlem geçmişinde yalnız yetkiliye görünür', async () => {
    const t = (await api(A).post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, lines: [{ productId: et, quantity: 1, unitId: adet, unitPrice: 5_000 }] }).expect(201)).body;
    await api(A).put(`/stock/transfers/${t.id}`).send({ lines: [{ productId: et, quantity: 2, unitId: adet, unitPrice: 5_000 }] }).expect(200);
    const meta = async (who: { token: string }) => (await get(who, '/audit-trail', { action: 'stock.transfer_updated' })).items[0].meta;
    expect(await meta(viewer)).toMatchObject({ documentNo: t.documentNo, before: 5_000, after: 10_000 });
    expect(await meta(auditor)).toEqual({ documentNo: t.documentNo, lineCount: 1 });
  });

  it('teslim farkı faturası açılınca tutar maliyeti görmeyene dönmez', async () => {
    const draft = async (who: { token: string }) => {
      const t = (await api(A).post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, invoiced: true, vatRate: 10, lines: [{ productId: et, quantity: 2, unitId: adet, unitPrice: 5_000 }] }).expect(201)).body;
      await api(A).post(`/stock/transfers/${t.id}/receive`).send({ shortageAction: 'WRITE_OFF', lines: [{ lineId: t.lines[0].id, receivedQuantity: 1, reason: 'SHORT' }] }).expect(200);
      return (await api(who).post(`/stock/transfers/${t.id}/difference-invoice`).expect(201)).body.invoices;
    };
    expect(await draft(viewer)).toEqual([expect.objectContaining({ kind: 'PURCHASE', grandTotal: 5_500 }), expect.objectContaining({ kind: 'SALES', grandTotal: 5_500 })]);
    expect(await draft(mover)).toEqual([expect.objectContaining({ kind: 'PURCHASE', grandTotal: null, status: 'DRAFT' }), expect.objectContaining({ kind: 'SALES', grandTotal: null, status: 'DRAFT' })]);
  });
});
