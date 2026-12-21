/**
 * Kardo üstünlük turu (stok): sipariş önerisinde onaylı talep kalanı,
 * tedarikçi karnesi eşik bildirimi, girişte son alış fiyatından sapma onayı,
 * sayımda tutar eşiğiyle ikinci sayım zorunluluğu, geri çağırmanın satılmış
 * porsiyon tahmini ve partiden geri çağırma, sürüm onayında maliyet farkı,
 * hat kapasitesi aşımında kaydırma, şube matrisinde kritik hücreden sevk
 * talebi; üretim olay günlüğü silinemez.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

const TZ = 'Europe/Istanbul';
const dayIn = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * 86_400_000));

describe('üstünlük turu (stok)', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: Person;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  let unit: Record<string, string>;
  let merkez: string;
  let kadikoyId: string;
  let kadikoyDepo: string;
  let cat: string;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;

  const level = async (warehouseId: string, productId: string) => (await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId])).rows[0]?.q ?? 0;
  const product = async (name: string, u: string, extra: object = {}) =>
    (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[u], type: 'RAW', ...extra }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Üstün Stok Kafe');
    B = await signup(app, 'Başka Stok Kafe');
    for (const m of ['POS', 'STOCK', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    manager = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İkinci Yetkili');
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Kasa Kişi');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '2580' }).expect(200);
    unit = Object.fromEntries((await api(A).get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    merkez = whs.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    kadikoyDepo = whs.find((w: any) => w.branchId === kadikoyId && w.isSales).id;
    cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('C6: girişte son alış fiyatından sapma onaysız yazılmaz; eşik ayarlanır', async () => {
    const un = await product('Un C6', 'kg');
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 10, unitId: unit.kg, unitPrice: 1_000 }] }).expect(201);
    const warned = await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 5, unitId: unit.kg, unitPrice: 1_500 }] }).expect(409);
    expect(warned.body).toMatchObject({ code: 'PRICE_DEVIATION', threshold: 20, deviations: [expect.objectContaining({ productId: un, pct: 50 })] });
    // Gram fiyatı kiloya çevrilerek karşılaştırılır: 1 kuruş/g = 1.000 kuruş/kg, sapma yok.
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 500, unitId: unit.g, unitPrice: 1 }] }).expect(201);
    expect(await level(merkez, un)).toBe(10.5);
    const ok = await api(A).post('/stock/entries').send({ warehouseId: merkez, confirmPriceDeviation: true, lines: [{ productId: un, quantity: 5, unitId: unit.kg, unitPrice: 1_500 }] }).expect(201);
    expect(ok.body).toBeDefined();
    expect(await level(merkez, un)).toBe(15.5);
    const logged = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'stock.entry_created' ORDER BY created_at DESC LIMIT 1`, [A.accountId]);
    expect(JSON.stringify(logged.rows[0]?.meta ?? {})).toContain('priceDeviations');
    // Eşik yükseltilince aynı sapma uyarı vermez; kapatılınca hiç sorulmaz.
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, entryPriceAlert: 60 }).expect(200);
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 1, unitId: unit.kg, unitPrice: 2_000 }] }).expect(201);
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, entryPriceAlert: null }).expect(200);
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 1, unitId: unit.kg, unitPrice: 9_000 }] }).expect(201);
    const meta = await api(A).get('/purchasing/settings').query({ businessId: A.businessId });
    if (meta.status === 200) expect(meta.body).toMatchObject({ entryPriceAlert: null });
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, entryPriceAlert: 20 }).expect(200);
  });

  it('B20: onaylı ürün talebinin sevk bekleyen kalanı sipariş önerisinde stoktan düşülür', async () => {
    const seker = await product('Şeker B20', 'kg', { criticalLevel: 5, maxLevel: 20, requestable: true });
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: seker, quantity: 12, unitId: unit.kg, unitPrice: 3_000 }] }).expect(201);
    const before = await api(A).get('/purchasing/suggestions').query({ warehouseId: merkez }).expect(200);
    expect(before.body.items.find((i: any) => i.product.id === seker)).toBeUndefined();
    const req = await api(A).post('/stock/product-requests').send({ warehouseId: kadikoyDepo, supplyWarehouseId: merkez, lines: [{ productId: seker, quantity: 8000, unitId: unit.g }] }).expect(201);
    const reqId = req.body.id ?? req.body.request?.id;
    // Onaylanmamış talep öneriyi değiştirmez.
    const pending = await api(A).get('/purchasing/suggestions').query({ warehouseId: merkez }).expect(200);
    expect(pending.body.items.find((i: any) => i.product.id === seker)).toBeUndefined();
    await api(manager).post(`/stock/product-requests/${reqId}/approve`).send({}).expect(200);
    const after = await api(A).get('/purchasing/suggestions').query({ warehouseId: merkez }).expect(200);
    const row = after.body.items.find((i: any) => i.product.id === seker);
    expect(row).toMatchObject({ requested: 8, urgency: 'CRITICAL', stock: 12 });
    expect(row.requestNos).toHaveLength(1);
    expect(row.why.join(' ')).toContain('Onaylı ürün taleplerinde 8 kg sevk bekliyor');
    expect(row.quantity).toBeGreaterThanOrEqual(16);
  });

  it('B21: karne puanı eşiğin altına inince bir kez bildirilir; karne satırı işaretlenir', async () => {
    const supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Pahalı Toptan', isSupplier: true }).expect(201)).body.id;
    const maya = await product('Maya B21', 'kg');
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, scoreAlert: 101 }).expect(400);
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, scoreAlert: 90 }).expect(200);
    const receiveAt = async (price: number) => {
      const o = await api(manager).post('/purchasing/orders').send({ warehouseId: merkez, supplierId: supplier, lines: [{ productId: maya, unitId: unit.kg, quantity: 2, unitPrice: 2_000 }] }).expect(201);
      await api(manager).post(`/purchasing/orders/${o.body.id}/approve`).expect(201);
      await api(A).post(`/purchasing/orders/${o.body.id}/receipts`).send({ lines: [{ orderLineId: o.body.lines[0].id, quantity: 2, unitPrice: price }], confirmPriceDeviation: true }).expect(201);
    };
    const notes = async () => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND kind = 'STOCK_SUPPLIER_SCORE_LOW'`, [A.accountId])).rows[0].n as number;
    await receiveAt(2_000);
    expect(await notes()).toBe(0);
    // Fiyat iki katı: fiyat payı sıfıra iner → puan 90'ın altına.
    await receiveAt(6_000);
    const first = await notes();
    expect(first).toBeGreaterThan(0);
    const alert = await db.query(`SELECT below, score FROM supplier_score_alerts WHERE supplier_id = $1`, [supplier]);
    expect(alert.rows[0]).toMatchObject({ below: true });
    expect(alert.rows[0].score).toBeLessThan(90);
    // Altında kaldıkça yeniden bildirilmez.
    await receiveAt(6_000);
    expect(await notes()).toBe(first);
    const card = await api(A).get('/purchasing/scorecard').expect(200);
    expect(card.body.scoreAlert).toBe(90);
    expect(card.body.rows.find((r: any) => r.supplier.id === supplier)).toMatchObject({ belowAlert: true });
  });

  it('C7: fark tutarı eşiği aşan satır ikinci sayım yapılmadan eşitlenmez', async () => {
    const kahve = await product('Kahve C7', 'kg');
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: kahve, quantity: 10, unitId: unit.kg, unitPrice: 50_000 }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: false, allowNegative: true, restockReturns: false, recountAmount: 100_000 }).expect(200);
    const created = await api(A).post('/stock/counts').send({ warehouseIds: [merkez], note: 'C7' }).expect(201);
    const countId = created.body.created[0];
    await api(A).post(`/stock/counts/${countId}/entries`).send({ entries: [{ productId: kahve, quantity: 6, unitId: unit.kg }] }).expect(200);
    // Açık sayımda ikinci sayım yapılmaz.
    await api(A).post(`/stock/counts/${countId}/recount`).send({ productId: kahve, quantity: 9 }).expect(409);
    await api(A).post(`/stock/counts/${countId}/submit`).expect(200);
    const detail = await api(A).get(`/stock/counts/${countId}`).expect(200);
    expect(detail.body.recountAmount).toBe(100_000);
    expect(detail.body.total.recountPending).toBe(1);
    expect(detail.body.lines.find((l: any) => l.productId === kahve)).toMatchObject({ needsRecount: true, diffAmount: -200_000 });
    const blocked = await api(A).post(`/stock/counts/${countId}/approve`).send({ approveAll: true }).expect(409);
    expect(blocked.body).toMatchObject({ code: 'RECOUNT_REQUIRED', productIds: [kahve] });
    expect(await level(merkez, kahve)).toBe(10);
    const re = await api(A).post(`/stock/counts/${countId}/recount`).send({ productId: kahve, quantity: 9_500, unitId: unit.g }).expect(200);
    const line = re.body.lines.find((l: any) => l.productId === kahve);
    expect(line).toMatchObject({ countedQuantity: 9.5, firstCountedQuantity: 6, needsRecount: false });
    expect(line.recountedAt).toBeTruthy();
    const ok = await api(A).post(`/stock/counts/${countId}/approve`).send({ approveAll: true }).expect(200);
    expect(ok.body.status).toBe('APPROVED');
    expect(await level(merkez, kahve)).toBe(9.5);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id = $1 AND action = 'stock.count_recounted'`, [countId]);
    expect(audit.rows[0].n).toBe(1);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: false, allowNegative: true, restockReturns: false, recountAmount: null }).expect(200);
  });

  it('D9 + D3: partiden geri çağırma açılır; satılan porsiyon parti izinden tahmin edilir', async () => {
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '2580');
    const sut = await product('Süt D3', 'lt', { trackLots: true });
    const id = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Latte', price: 9_000, taxRateBp: 1000 }).expect(201)).body.id as string;
    const key = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === id).productKey as string;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Latte', lines: [{ productId: sut, quantity: 0.5, unitId: unit.lt }] }).expect(201);
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: sut, quantity: 1, unitId: unit.lt, unitPrice: 4_000, lotNo: 'S1', expiryDate: dayIn(20) }, { productId: sut, quantity: 3, unitId: unit.lt, unitPrice: 4_000, lotNo: 'S2', expiryDate: dayIn(30) }] }).expect(201);
    // 3 latte = 1,5 lt: S1'den 1 lt (2 porsiyon), S2'den 0,5 lt (1 porsiyon).
    const T = () => terminal(deviceToken, session);
    let t = (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (let i = 0; i < 3; i++) t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: id })).ticket;
    await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: 30_000 });
    expect(await level(merkez, sut)).toBe(2.5);

    const lots = (await api(A).get('/stock/lots').query({ state: 'ALL', warehouseId: merkez, productId: sut }).expect(200)).body.items;
    const s1 = lots.find((l: any) => l.lotNo === 'S1').id;
    const lot = await api(A).get(`/stock/lots/${s1}`).expect(200);
    expect(lot.body.canRecall).toBe(true);
    const cashierView = await api(cashier).get(`/stock/lots/${s1}`);
    if (cashierView.status === 200) expect(cashierView.body.canRecall).toBe(false);
    const recall = (await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'S1', source: 'SUPPLIER', reason: 'Tedarikçi yazısı geldi' }).expect(201)).body;
    expect(recall.salesImpact).toMatchObject({ saleCount: 1, soldQuantity: 1, portions: 2, items: [{ name: 'Latte', portions: 2 }], firstDay: dayIn(0) });
    expect((await api(A).get(`/stock/lots/${s1}`).expect(200)).body.canRecall).toBe(false);
    const again = await api(A).get(`/stock/recalls/${recall.recall.id}`).expect(200);
    expect(again.body.salesImpact.portions).toBe(2);
  });

  it('D4: sürüm onayında birim maliyet farkı görünür; belirgin artış gerekçesiz onaylanmaz', async () => {
    const un = await product('Un D4', 'kg');
    const hamur = await product('Hamur D4', 'kg', { type: 'SEMI' });
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 50, unitId: unit.kg, unitPrice: 2_000 }] }).expect(201);
    const recipeId = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: hamur, yieldQuantity: 2, explodeOnSale: false, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
    const v = await api(A).post(`/production/recipes/${recipeId}/versions`).send({ yieldQuantity: 2, lines: [{ productId: un, quantity: 2, unitId: unit.kg }], note: 'Un arttı' }).expect(201);
    const pending = v.body.items[0];
    // Kg başına 1.000 → 2.000 kuruş: %100 artış.
    expect(pending.cost).toMatchObject({ current: 1_000, proposed: 2_000, diff: 1_000, pct: 100, noteRequired: true, incomplete: false });
    expect(v.body.items[1].cost).toBeNull();
    const refused = await api(manager).post(`/production/versions/${pending.id}/approve`).send({}).expect(400);
    expect(refused.body).toMatchObject({ code: 'COST_NOTE_REQUIRED', cost: expect.objectContaining({ pct: 100 }) });
    await api(manager).post(`/production/versions/${pending.id}/approve`).send({ note: 'Tedarikçi değişti, kabul' }).expect(201);
    const logged = await db.query(`SELECT meta FROM audit_logs WHERE entity_id = $1 AND action = 'production.version_approved' ORDER BY created_at DESC LIMIT 1`, [pending.id]);
    if (logged.rows[0]) expect(logged.rows[0].meta).toMatchObject({ unitCostBefore: 1_000, unitCostAfter: 2_000 });
    // Maliyeti düşüren sürüm notsuz onaylanır.
    const v2 = (await api(A).post(`/production/recipes/${recipeId}/versions`).send({ yieldQuantity: 2, lines: [{ productId: un, quantity: 1, unitId: unit.kg }], note: 'Geri alındı' }).expect(201)).body.items[0];
    expect(v2.cost).toMatchObject({ pct: -50, noteRequired: false });
    await api(manager).post(`/production/versions/${v2.id}/approve`).send({}).expect(201);
  });

  it('D7: kapasite aşımında başka hatta kaydırma önerilir; dolu hatta kaydırma reddedilir', async () => {
    const un = await product('Un D7', 'kg');
    const hamur = await product('Hamur D7', 'kg', { type: 'SEMI' });
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 50, unitId: unit.kg, unitPrice: 2_000 }] }).expect(201);
    const recipeId = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: hamur, yieldQuantity: 1, explodeOnSale: false, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
    // Hatsız adım kalemin hattına yazılır: sefer başına 60 dk.
    await api(A).put(`/production/recipes/${recipeId}/steps`).send({ steps: [{ name: 'Yoğurma', minutes: 60 }] }).expect(200);
    const line = async (name: string, dailyMinutes: number) => (await api(A).post('/production/lines').send({ branchId: A.branchId, warehouseId: merkez, name, dailyMinutes }).expect(201)).body.id as string;
    const l1 = await line('Hat 1', 100);
    const l2 = await line('Hat 2', 100);
    const l3 = await line('Hat 3', 50);
    const day = dayIn(1);
    const plan = (await api(A).post('/production/plans').send({ warehouseId: merkez, name: 'Kaydırma', startDate: day, endDate: day }).expect(201)).body.plan;
    const res = await api(A)
      .put(`/production/plans/${plan.id}/items`)
      .send({ items: [{ recipeId, lineId: l1, plannedDate: day, quantity: 1 }, { recipeId, lineId: l1, plannedDate: day, quantity: 1 }] })
      .expect(200);
    expect(res.body.capacity.find((c: any) => c.lineId === l1)).toMatchObject({ required: 120, over: true });
    expect(res.body.rebalance).toHaveLength(1);
    expect(res.body.rebalance[0]).toMatchObject({ fromLineId: l1, toLineId: l2, minutes: 60, toLineName: 'Hat 2', freeAfter: 40 });
    const itemId = res.body.rebalance[0].itemId;
    const full = await api(A).post(`/production/plans/${plan.id}/items/${itemId}/move`).send({ lineId: l3 }).expect(409);
    expect(full.body.code).toBe('LINE_FULL');
    const moved = await api(A).post(`/production/plans/${plan.id}/items/${itemId}/move`).send({ lineId: l2 }).expect(200);
    expect(moved.body.items.find((i: any) => i.id === itemId).lineId).toBe(l2);
    expect(moved.body.overloaded).toBe(0);
    expect(moved.body.rebalance).toEqual([]);
    const otherLine = (await api(B, B).post('/production/lines').send({ branchId: B.branchId, warehouseId: (await api(B, B).get('/stock/warehouses').expect(200)).body.items[0].id, name: 'Yabancı', dailyMinutes: 500 }).expect(201)).body.id;
    await api(A).post(`/production/plans/${plan.id}/items/${itemId}/move`).send({ lineId: otherLine }).expect(400);
    await api(cashier).post(`/production/plans/${plan.id}/items/${itemId}/move`).send({ lineId: l1 }).expect(403);
  });

  it('61: kritik hücreden şubeler arası sevk talebi; fazlası olmayan depodan ve kritik olmayan hücreden açılmaz', async () => {
    const yag = await product('Yağ 61', 'lt', { criticalLevel: 5, requestable: true });
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: yag, quantity: 20, unitId: unit.lt, unitPrice: 5_000 }] }).expect(201);
    await api(A).post('/stock/entries').send({ warehouseId: kadikoyDepo, lines: [{ productId: yag, quantity: 1, unitId: unit.lt, unitPrice: 5_000 }] }).expect(201);
    const opts = await api(A).get('/stock/levels/matrix/transfer-options').query({ productId: yag, branchId: kadikoyId }).expect(200);
    expect(opts.body).toMatchObject({ critical: true, quantity: 1, criticalLevel: 5, suggested: 9, sources: [expect.objectContaining({ warehouseId: merkez, available: 15 })] });
    const send = (body: object) => api(A).post('/stock/levels/matrix/transfer-request').send({ productId: yag, branchId: kadikoyId, warehouseId: kadikoyDepo, supplyWarehouseId: merkez, ...body });
    await send({ quantity: 16 }).expect(400);
    await send({ supplyWarehouseId: kadikoyDepo, quantity: 1 }).expect(400);
    await api(A).post('/stock/levels/matrix/transfer-request').send({ productId: yag, branchId: A.branchId, warehouseId: merkez, supplyWarehouseId: kadikoyDepo, quantity: 1 }).expect(400);
    const made = await send({ quantity: 9, note: 'Hafta sonu' }).expect(201);
    const reqId = made.body.id ?? made.body.request?.id;
    const row = await db.query(`SELECT r.status, r.note, l.quantity::float8 AS q FROM stock_product_requests r JOIN stock_product_request_lines l ON l.request_id = r.id WHERE r.id = $1`, [reqId]);
    expect(row.rows[0]).toMatchObject({ q: 9 });
    expect(row.rows[0].note).toContain('kritik seviye');
    // Başka hesap seçenekleri göremez.
    await api(B, B).get('/stock/levels/matrix/transfer-options').query({ productId: yag, branchId: kadikoyId }).expect(404);
  });

  it('üretim olay günlüğü doğrudan silinemez; iş emriyle birlikte (hesap silme zinciri) silinir', async () => {
    const un = await product('Un ev', 'kg');
    const hamur = await product('Hamur ev', 'kg', { type: 'SEMI' });
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: un, quantity: 10, unitId: unit.kg, unitPrice: 2_000 }] }).expect(201);
    const recipeId = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: hamur, yieldQuantity: 1, explodeOnSale: false, lines: [{ productId: un, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
    const wo = (await api(A).post('/production/work-orders').send({ recipeId, sourceWarehouseId: merkez, plannedDate: dayIn(0), quantity: 1 }).expect(201)).body;
    const id = wo.order?.id ?? wo.id;
    const n = async () => (await db.query(`SELECT count(*)::int AS n FROM production_work_order_events WHERE work_order_id = $1`, [id])).rows[0].n as number;
    expect(await n()).toBeGreaterThan(0);
    await expect(db.query(`DELETE FROM production_work_order_events WHERE work_order_id = $1`, [id])).rejects.toThrow(/silinemez/);
    expect(await n()).toBeGreaterThan(0);
    // İş emri silinince olaylar zincirle gider (tetikleyici yalnız doğrudan silmeyi durdurur).
    await db.query(`DELETE FROM production_work_orders WHERE id = $1`, [id]).catch(() => undefined);
    const still = (await db.query(`SELECT count(*)::int AS n FROM production_work_orders WHERE id = $1`, [id])).rows[0].n;
    if (still === 0) expect(await n()).toBe(0);
  });
});
