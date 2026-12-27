/**
 * Asıl faturadan iade (isletme-102, isletme-106): tam ya da kalem kalem iade,
 * kalan miktar ve tutar, aynı anda gelen istekler, stok, maliyet, bakiye, KDV
 * ve e-belge bilgisinin asıl faturayı izlemesi, iptal ve elle girilmiş iadeler.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const day = (back = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

describe('asıl faturadan iade', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let B: SignedUp;
  let depo: string;
  let ikinciDepo: string;
  let kg: string;
  let un: string;
  let supplier: string;
  let customer: string;
  let no = 0;
  const api = (u: { token: string } = A, account: SignedUp = A) => as(app, u.token, account.accountId);
  const { race, row } = raceKit(() => db, () => holder);
  const reason = { reason: 'Yanlış kayıt' };
  const nextNo = (p = 'IAD') => `${p}2027${String((no += 1)).padStart(9, '0')}`;
  const level = async (w = depo, p = un) => Number((await db.query(`SELECT COALESCE(sum(quantity), 0) AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [w, p])).rows[0].q);
  const payable = async () => (await api().get('/finance/invoices/summary').expect(200)).body.payable as number;

  const line = (over: object = {}) => ({ productName: 'Un', quantity: 10, unit: 'kg', unitPrice: 1_000, vatRate: 1, stockProductId: un, stockUnitId: kg, ...over });
  async function invoice(over: Record<string, unknown> = {}, approve = true) {
    const inv = (await api().post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: nextNo('ALS'), documentDate: day(1), stockWarehouseId: depo, lines: [line()], ...over }).expect(201)).body;
    if (!approve) return inv;
    return (await api().post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200)).body;
  }
  const giveBack = (id: string, body: object = {}) => api().post(`/finance/invoices/${id}/returns`).send({ documentNo: nextNo(), documentDate: day(), ...body });
  const approve = (id: string) => api().post(`/finance/invoices/${id}/approve`).send({}).expect(200);
  const returnable = async (id: string) => (await api().get(`/finance/invoices/${id}/returnable`).expect(200)).body;
  const detail = async (id: string) => (await api().get(`/finance/invoices/${id}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'İade Lokantası');
    B = await signup(app, 'Komşu Lokanta');
    for (const m of ['STOCK', 'FINANCE']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items[0].id;
    ikinciDepo = (await api().post('/stock/warehouses').send({ branchId: A.branchId, name: 'Arka depo' }).expect(201)).body.id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Un', unitId: kg }).expect(201)).body.id;
    supplier = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen Toptan', isSupplier: true }).expect(201)).body.id;
    customer = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Kermes Derneği', isCustomer: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  it('tam iade: tutar, KDV, bakiye, stok ve maliyet asıl faturayı izler; iptal kalanı geri açar', async () => {
    const debt = await payable();
    const inv = await invoice({ stockWarehouseId: ikinciDepo, discount: 333, shipping: 500, rounding: 7, lines: [line({ unitPrice: 1_111 }), line({ productName: 'Hizmet', quantity: 3, unitPrice: 999, vatRate: 20, stockProductId: null, stockUnitId: null })] });
    const before = await level(ikinciDepo);
    // Arada daha pahalı alış: iadenin maliyeti son fiyat değil, asıl faturanın fiyatıdır.
    await invoice({ lines: [line({ unitPrice: 2_000 })], documentDate: day() });
    const debtWith = await payable();

    const open = await returnable(inv.id);
    expect(open).toMatchObject({ canReturn: true, state: 'NONE', currency: 'TRY', remainingTotal: inv.grandTotal, returnedTotal: 0, pendingTotal: 0, remainingShipping: 500 });
    expect(open.lines[0]).toMatchObject({ lineId: inv.lines[0].id, quantity: 10, remainingQuantity: 10, returnedQuantity: 0, pendingQuantity: 0 });

    const ret = (await giveBack(inv.id, { all: true, expectedTotal: inv.grandTotal }).expect(201)).body;
    expect(ret).toMatchObject({
      status: 'DRAFT', kind: 'PURCHASE', isReturn: true, partyId: supplier, branchId: A.branchId, duplicate: false,
      grandTotal: inv.grandTotal, vatTotal: inv.vatTotal, discount: 333, shipping: 500, rounding: 7, vatBreakdown: inv.vatBreakdown,
      returnLink: 'ORIGINAL', returnOf: { id: inv.id, documentNo: inv.documentNo },
    });
    expect(ret.lines[0]).toMatchObject({ returnOfLineId: inv.lines[0].id, quantity: 10, base: inv.lines[0].base, vat: inv.lines[0].vat, stockProductId: un });
    // Taslak iade de kalanı ayırır ama bakiyeye ve stoğa dokunmaz.
    expect(await returnable(inv.id)).toMatchObject({ canReturn: false, state: 'FULL', remainingTotal: 0, pendingTotal: inv.grandTotal, returnedTotal: 0 });
    expect(await level(ikinciDepo)).toBe(before);
    expect(await payable()).toBe(debtWith);

    await approve(ret.id);
    expect(await level(ikinciDepo)).toBe(before - 10);
    expect(await payable()).toBe(debtWith - inv.grandTotal);
    const moves = (await db.query(`SELECT quantity, unit_cost, warehouse_id FROM stock_movements WHERE source_type = 'INVOICE' AND source_id = $1`, [ret.id])).rows;
    expect(moves).toHaveLength(1);
    expect(moves[0].warehouse_id).toBe(ikinciDepo);
    expect(Number(moves[0].unit_cost)).toBeCloseTo(inv.lines[0].base / 10, 4);
    // Geri gönderilen faturanın ödenecek kısmı kalmaz.
    expect(await detail(inv.id)).toMatchObject({ open: 0, returned: inv.grandTotal, returnSummary: { state: 'FULL', returnedTotal: inv.grandTotal, remainingTotal: 0, returns: [{ id: ret.id, status: 'APPROVED' }] } });
    const targets = (await api().get(`/finance/invoices/open?partyId=${supplier}&kind=PAYMENT`).expect(200)).body.items;
    expect(targets.some((t: any) => t.id === inv.id)).toBe(false);
    const listed = (await api().get('/finance/invoices').query({ q: inv.documentNo }).expect(200)).body.items;
    expect(listed.find((i: any) => i.id === inv.id)).toMatchObject({ returnState: 'FULL', returned: inv.grandTotal });

    const again = await giveBack(inv.id, { all: true }).expect(409);
    expect(again.body.code).toBe('RETURN_NOTHING_LEFT');

    await api().post(`/finance/invoices/${ret.id}/cancel`).send(reason).expect(200);
    expect(await level(ikinciDepo)).toBe(before);
    expect(await returnable(inv.id)).toMatchObject({ canReturn: true, state: 'NONE', remainingTotal: inv.grandTotal });
    const back = (await db.query(`SELECT unit_cost FROM stock_movements WHERE source_type = 'INVOICE' AND source_id = $1 AND quantity > 0`, [ret.id])).rows;
    expect(Number(back[0].unit_cost)).toBeCloseTo(inv.lines[0].base / 10, 4);
    await giveBack(inv.id, { all: true }).expect(201);
    expect(await payable()).toBeGreaterThan(debt);
  });

  it('kalem kalem iade: kalan düşer, kuruş kaybolmaz, fazlası reddedilir', async () => {
    const inv = await invoice({ lines: [line({ quantity: 3, unitPrice: 3_333.33, vatRate: 20 })] });
    const lineId = inv.lines[0].id;
    let sum = 0;
    for (const quantity of [1, 1]) sum += (await giveBack(inv.id, { lines: [{ lineId, quantity }] }).expect(201)).body.grandTotal;
    expect(await returnable(inv.id)).toMatchObject({ state: 'PARTIAL', remainingTotal: inv.grandTotal - sum, lines: [{ remainingQuantity: 1, pendingQuantity: 2 }] });
    await giveBack(inv.id, { lines: [{ lineId: randomUUID(), quantity: 1 }] }).expect(400);
    const over = await giveBack(inv.id, { lines: [{ lineId, quantity: 1.5 }] }).expect(409);
    expect(over.body).toMatchObject({ code: 'RETURN_EXCEEDS', lineId, remainingQuantity: 1 });
    const stale = await giveBack(inv.id, { all: true, expectedTotal: inv.grandTotal }).expect(409);
    expect(stale.body).toMatchObject({ code: 'RETURN_CHANGED', remainingTotal: inv.grandTotal - sum });
    sum += (await giveBack(inv.id, { lines: [{ lineId, quantity: 1 }] }).expect(201)).body.grandTotal;
    expect(sum).toBe(inv.grandTotal);
    await giveBack(inv.id, {}).expect(400);
  });

  it('aynı anda iki kişi iade ederse biri işler; yinelenen istek tek iade açar', async () => {
    const inv = await invoice();
    const lines = [{ lineId: inv.lines[0].id, quantity: 7 }];
    const r = await race(row('ledger_invoices', inv.id), () => giveBack(inv.id, { lines }), () => giveBack(inv.id, { lines }));
    expect(codes(r).sort()).toEqual([201, 409]);
    expect(r.find((x) => x.status === 409)!.body.code).toBe('RETURN_EXCEEDS');

    const key = { clientRequestId: randomUUID(), documentNo: nextNo(), lines: [{ lineId: inv.lines[0].id, quantity: 1 }] };
    const twice = await race(row('ledger_invoices', inv.id), () => giveBack(inv.id, key), () => giveBack(inv.id, key));
    expect(codes(twice)).toEqual([201, 201]);
    expect(twice[0].body.id).toBe(twice[1].body.id);
    expect(twice.map((x) => x.body.duplicate).sort()).toEqual([false, true]);
    expect((await returnable(inv.id)).lines[0].remainingQuantity).toBe(2);
    const reused = await giveBack(inv.id, { ...key, lines: [{ lineId: inv.lines[0].id, quantity: 2 }] }).expect(409);
    expect(reused.body.code).toBe('REQUEST_ID_REUSED');
  });

  it('iadesi olan asıl fatura iptal edilmez, onayı kaldırılmaz; iade silinince olur', async () => {
    const inv = await invoice();
    const ret = (await giveBack(inv.id, { all: true }).expect(201)).body;
    for (const action of ['cancel', 'unapprove']) {
      const r = await api().post(`/finance/invoices/${inv.id}/${action}`).send(reason).expect(409);
      expect(r.body).toMatchObject({ code: 'INVOICE_HAS_RETURNS', returns: [{ id: ret.id, documentNo: ret.documentNo, status: 'DRAFT' }] });
    }
    await api().delete(`/finance/invoices/${ret.id}`).expect(204);
    const r = await race(row('ledger_invoices', inv.id), () => api().post(`/finance/invoices/${inv.id}/cancel`).send(reason), () => giveBack(inv.id, { all: true }));
    expect(codes(r)).toEqual([200, 409]);
    expect(await returnable(inv.id)).toMatchObject({ canReturn: false, blockedReason: 'NOT_APPROVED' });
  });

  it('bağlı iadenin kalemleri, carisi ve şubesi değişmez; belge bilgisi düzeltilir', async () => {
    const inv = await invoice({ lines: [line({ quantity: 3, unitPrice: 3_333.33 })] });
    const ret = (await giveBack(inv.id, { lines: [{ lineId: inv.lines[0].id, quantity: 1 }] }).expect(201)).body;
    const same = { partyType: 'SUPPLIER', partyId: supplier, documentDate: ret.documentDate, isReturn: true, discount: ret.discount, shipping: 0, shippingVatRate: 20, rounding: ret.rounding, expenseCategoryId: null };
    const lines = ret.lines.map((l: any) => ({ productName: l.productName, quantity: l.quantity, unit: l.unit, unitPrice: Math.round(l.unitPrice), vatRate: l.vatRate, vatIncluded: l.vatIncluded, discount: l.discount, otv: l.otv }));
    const documentNo = nextNo();
    const saved = (await api().patch(`/finance/invoices/${ret.id}`).send({ ...same, documentNo, description: 'Ezik geldi', lines }).expect(200)).body;
    expect(saved).toMatchObject({ documentNo, description: 'Ezik geldi', grandTotal: ret.grandTotal, returnLink: 'ORIGINAL' });
    expect(saved.lines[0]).toMatchObject({ id: ret.lines[0].id, stockProductId: un, returnOfLineId: inv.lines[0].id });
    for (const body of [{ lines: [{ ...lines[0], quantity: 3 }] }, { isReturn: false }, { discount: 5 }, { partyType: 'BRANCH', counterBranchId: randomUUID() }]) {
      const r = await api().patch(`/finance/invoices/${ret.id}`).send(body).expect(409);
      expect(r.body.code).toBe('RETURN_LOCKED');
    }
    await api().patch(`/finance/invoices/${ret.id}`).send({ documentDate: day(5) }).expect(400);
    const other = (await api().post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;
    expect((await api().post(`/finance/invoices/${ret.id}/move-branch`).send({ branchId: other, ...reason }).expect(409)).body.code).toBe('RETURN_LOCKED');
  });

  it('müşteri faturasının iadesi alacağı düşürür, stoğa dokunmaz', async () => {
    const receivable = async () => (await api().get('/finance/invoices/summary').expect(200)).body.receivable as number;
    const inv = await invoice({ kind: 'SALES', partyType: 'CUSTOMER', partyId: customer, stockWarehouseId: null, lines: [line({ stockProductId: null, stockUnitId: null, vatRate: 10 })] });
    const [owed, stock] = [await receivable(), await level()];
    const ret = (await giveBack(inv.id, { lines: [{ lineId: inv.lines[0].id, quantity: 4 }] }).expect(201)).body;
    expect(ret).toMatchObject({ kind: 'SALES', partyType: 'CUSTOMER', partyId: customer, grandTotal: 4_400, vatTotal: 400 });
    await approve(ret.id);
    expect(await receivable()).toBe(owed - 4_400);
    expect(await level()).toBe(stock);
    expect((await detail(inv.id)).open).toBe(inv.grandTotal - 4_400);
  });

  it('mal siparişle girdiyse iade o malı düşer; hiç girmediyse stok değişmez', async () => {
    const o = (await api().post('/purchasing/orders').send({ warehouseId: ikinciDepo, supplierId: supplier, lines: [{ productId: un, unitId: kg, quantity: 5, unitPrice: 900 }] }).expect(201)).body;
    await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    await api().post(`/purchasing/orders/${o.id}/receipts`).send({ confirmPriceDeviation: true, lines: [{ orderLineId: o.lines[0].id, quantity: 5 }] }).expect(201);
    const inv = await invoice({ lines: [line({ quantity: 5, unitPrice: 1_000 })] }, false);
    await api().post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv.id, note: 'Fiyat farkı biliniyor' }).expect(201);
    await api().post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    const [main, back] = [await level(), await level(ikinciDepo)];
    const ret = (await giveBack(inv.id, { lines: [{ lineId: inv.lines[0].id, quantity: 2 }] }).expect(201)).body;
    await approve(ret.id);
    expect([await level(), await level(ikinciDepo)]).toEqual([main, back - 2]);
    expect(Number((await db.query(`SELECT unit_cost FROM stock_movements WHERE source_id = $1`, [ret.id])).rows[0].unit_cost)).toBe(900);

    await api().put('/modules/STOCK').send({ enabled: false }).expect(200);
    const dry = await invoice();
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    const kept = await level();
    const r2 = (await giveBack(dry.id, { all: true }).expect(201)).body;
    const done = await approve(r2.id);
    expect(done.body.applied.find((e: any) => e.key === 'STOCK').meta).toMatchObject({ originalNotStocked: true });
    expect(await level()).toBe(kept);
  });

  it('parti takipli üründe iade, asıl girişin partisinden düşer', async () => {
    const categoryId = (await db.query(`SELECT category_id FROM stock_products WHERE id = $1`, [un])).rows[0].category_id;
    const sut = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Süt', unitId: kg, trackLots: true }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: depo, entryDate: day(3), lines: [{ productId: sut, unitId: kg, quantity: 10, lotNo: 'ESKI', expiryDate: '2030-01-01' }] }).expect(201);
    const inv = await invoice({ lines: [line({ productName: 'Süt', stockProductId: sut })] });
    const ret = (await giveBack(inv.id, { lines: [{ lineId: inv.lines[0].id, quantity: 4 }] }).expect(201)).body;
    await approve(ret.id);
    const lots = (await db.query(`SELECT lot_no, remaining FROM stock_lots WHERE product_id = $1`, [sut])).rows;
    expect(Number(lots.find((l) => l.lot_no === 'ESKI').remaining)).toBe(10);
    expect(Number(lots.find((l) => l.lot_no !== 'ESKI').remaining)).toBe(6);
  });

  it('e-belge ve para birimi asıl faturadan gelir', async () => {
    const inv = await invoice();
    const uuid = randomUUID();
    await db.query(
      `INSERT INTO incoming_einvoices (id, account_id, business_id, source, uuid, document_no, issue_date, profile, type_code, sender_tax_id, sender_name, currency, line_total, tax_total, payable_amount, status, invoice_id, created_by_name, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'UPLOAD', $3, $4, $5, 'TICARIFATURA', 'SATIS', '1234567890', 'Değirmen', 'TRY', 10000, 100, 10100, 'CONVERTED', $6, 'Test', now())`,
      [A.accountId, A.businessId, uuid, inv.documentNo, inv.documentDate, inv.id],
    );
    const eDocument = { typeCode: 'IADE', profile: 'TEMELFATURA', original: { uuid, documentNo: inv.documentNo, issueDate: inv.documentDate, profile: 'TICARIFATURA', typeCode: 'SATIS' } };
    expect(await returnable(inv.id)).toMatchObject({ currency: 'TRY', eDocument });
    const ret = (await giveBack(inv.id, { all: true }).expect(201)).body;
    expect(ret).toMatchObject({ currency: 'TRY', eDocument });
  });

  it('elle girilmiş iade bağlantısız görünür, bağlanır, kalandan düşer ve bağı kaldırılır', async () => {
    const inv = await invoice();
    const manual = await invoice({ isReturn: true, documentNo: nextNo(), documentDate: day(), lines: [line({ quantity: 4 })] });
    expect(manual).toMatchObject({ returnLink: 'UNLINKED', returnOf: null });
    const stock = await level();
    expect((await returnable(inv.id)).unlinkedReturns.map((r: any) => r.id)).toContain(manual.id);
    const linked = (await api().put(`/finance/invoices/${manual.id}/return-of`).send({ invoiceId: inv.id }).expect(200)).body;
    expect(linked).toMatchObject({ returnLink: 'LINKED', returnOf: { id: inv.id }, grandTotal: manual.grandTotal });
    expect(await level()).toBe(stock);
    expect(await returnable(inv.id)).toMatchObject({ state: 'PARTIAL', returnedTotal: manual.grandTotal, lines: [{ remainingQuantity: 6, returnedQuantity: 4 }] });

    const big = await invoice({ isReturn: true, documentNo: nextNo(), documentDate: day(), lines: [line({ quantity: 7 })] }, false);
    expect((await api().put(`/finance/invoices/${big.id}/return-of`).send({ invoiceId: inv.id }).expect(409)).body.code).toBe('RETURN_EXCEEDS');
    const strange = await invoice({ isReturn: true, documentNo: nextNo(), documentDate: day(), lines: [line({ productName: 'Şeker', quantity: 1, stockProductId: null, stockUnitId: null })] }, false);
    expect((await api().put(`/finance/invoices/${strange.id}/return-of`).send({ invoiceId: inv.id }).expect(409)).body.code).toBe('RETURN_LINE_NOT_FOUND');

    const free = (await api().delete(`/finance/invoices/${manual.id}/return-of`).expect(200)).body;
    expect(free).toMatchObject({ returnLink: 'UNLINKED', returnOf: null });
    expect((await returnable(inv.id)).lines[0].remainingQuantity).toBe(10);
    // Asıl faturadan açılan iadenin bağı kaldırılmaz.
    const own = (await giveBack(inv.id, { all: true }).expect(201)).body;
    expect((await api().delete(`/finance/invoices/${own.id}/return-of`).expect(409)).body.code).toBe('RETURN_LOCKED');
  });

  it('ucuza bağlanmış elle iadeden sonra kalan mal kendi fiyatıyla döner', async () => {
    const inv = await invoice();
    // 10 kg x 10,00; tedarikçi 5 kg'ı 8,00'den geri aldı. Kalan 5 kg'ın bedeli 50,00'dir, 60,00 değil.
    const cheap = await invoice({ isReturn: true, documentNo: nextNo(), documentDate: day(), lines: [line({ quantity: 5, unitPrice: 800 })] });
    await api().put(`/finance/invoices/${cheap.id}/return-of`).send({ invoiceId: inv.id }).expect(200);
    expect(await returnable(inv.id)).toMatchObject({ returnedTotal: 4_040, remainingTotal: 5_050, lines: [{ remainingQuantity: 5, remainingBase: 5_000, remainingVat: 50, remainingTotal: 5_050 }] });
    const rest = (await giveBack(inv.id, { all: true, expectedTotal: 5_050 }).expect(201)).body;
    expect(rest).toMatchObject({ subtotal: 5_000, vatTotal: 50, grandTotal: 5_050 });
    await approve(rest.id);
    expect((await detail(inv.id)).open).toBe(inv.grandTotal - 4_040 - 5_050);
    // Dosyada toplam, kapanan ve açık birbirini tutar.
    const csv = (await api().get('/finance/invoices/export').query({ format: 'csv', q: inv.documentNo }).expect(200)).text;
    expect(csv).toContain('90,9');
  });

  it('eksik teslim alınmış siparişin faturası iade edilince girenden fazlası düşmez', async () => {
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: [{ productId: un, unitId: kg, quantity: 10, unitPrice: 1_000 }] }).expect(201)).body;
    await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    const before = await level();
    await api().post(`/purchasing/orders/${o.id}/receipts`).send({ confirmPriceDeviation: true, lines: [{ orderLineId: o.lines[0].id, quantity: 6 }] }).expect(201);
    const inv = await invoice({}, false);
    await api().post(`/purchasing/orders/${o.id}/matches`).send({ invoiceId: inv.id, note: 'Eksik geldi' }).expect(201);
    await api().post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    expect(await level()).toBe(before + 6);
    const part = (await giveBack(inv.id, { lines: [{ lineId: inv.lines[0].id, quantity: 1 }] }).expect(201)).body;
    await approve(part.id);
    expect(await level()).toBe(before + 5);
    const rest = (await giveBack(inv.id, { all: true }).expect(201)).body;
    await approve(rest.id);
    expect(await level()).toBe(before);
    for (const r of [rest, part]) await api().post(`/finance/invoices/${r.id}/cancel`).send(reason).expect(200);
    expect(await level()).toBe(before + 6);
  });

  it('iadesi açılamayan belgeler, yetkisiz kişi ve başka hesap', async () => {
    const draft = await invoice({}, false);
    expect((await giveBack(draft.id, { all: true }).expect(409)).body.code).toBe('RETURN_NOT_ALLOWED');
    const manual = await invoice({ isReturn: true });
    expect((await giveBack(manual.id, { all: true }).expect(409)).body.code).toBe('RETURN_NOT_ALLOWED');
    const inv = await invoice();
    await giveBack(inv.id, { all: true, documentDate: day(9) }).expect(400);
    await api(B, B).get(`/finance/invoices/${inv.id}/returnable`).expect(404);
    await api(B, B).post(`/finance/invoices/${inv.id}/returns`).send({ documentNo: 'X1', documentDate: day(), all: true }).expect(404);
    const roleId = (await api().get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;
    const token = (await api().post('/invitations').send({ email: uniqueEmail('iade'), roleId, units: [{ branchId: A.branchId }] }).expect(201)).body.token;
    const staff = (await request(app.getHttpServer()).post('/invitations/accept').send({ token, fullName: 'Ali', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken;
    await api({ token: staff }).get(`/finance/invoices/${inv.id}/returnable`).expect(403);
    await api({ token: staff }).post(`/finance/invoices/${inv.id}/returns`).send({ documentNo: 'X1', documentDate: day(), all: true }).expect(403);
  });
});
