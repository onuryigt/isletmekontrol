/**
 * Satın alma zinciri: talep → (dört göz) onay → sipariş → (onay sınırında dört
 * göz) onay → kısmi/tam teslim (stok girişi) → alış faturasıyla eşleme (miktar
 * ve fiyat farkı, mükerrer stok koruması) → tedarikçi karnesi, sipariş önerisi,
 * PDF ve e-posta metni, hesaplar arası yalıtım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
const istDay = (ahead = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + ahead * 86_400_000));

describe('satın alma', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: { token: string };
  let merkez: string;
  let un: string;
  let seker: string;
  let supplier: string;
  let unit: Record<string, string>;
  let orderId: string;
  let invoiceNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const level = async (productId: string) => {
    const r = await db.query(`SELECT COALESCE(sum(quantity),0)::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [merkez, productId]);
    return r.rows[0].q as number;
  };
  const invoice = async (lines: { productId: string; quantity: number; unitPrice: number }[]) => {
    invoiceNo += 1;
    const res = await api(A)
      .post('/finance/invoices')
      .send({
        branchId: A.branchId,
        kind: 'PURCHASE',
        partyType: 'SUPPLIER',
        partyId: supplier,
        documentNo: `ALS2027${String(invoiceNo).padStart(9, '0')}`,
        documentDate: istDay(),
        stockWarehouseId: merkez,
        lines: lines.map((l) => ({ productName: 'Kalem', quantity: l.quantity, unit: 'Kg', unitPrice: l.unitPrice, vatRate: 1, stockProductId: l.productId, stockUnitId: unit.kg })),
      })
      .expect(201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Alım Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('alim'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'İkinci Yetkili', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    manager = { token: acc.body.accessToken };

    const units = await api(A).get('/stock/units').expect(200);
    unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = await api(A).get('/stock/warehouses').expect(200);
    merkez = whs.body.items.find((w: any) => w.isSales).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Un', unitId: unit.kg }).expect(201)).body.id;
    seker = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Şeker', unitId: unit.kg, criticalLevel: 5, maxLevel: 20 }).expect(201)).body.id;
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen Toptan', isSupplier: true, email: 'siparis@degirmen.test' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('talep açan kişi kendi talebini onaylayamaz; tedarikçisiz satır siparişe dönüşmeden önce sorulur', async () => {
    const req = await api(A).post('/purchasing/requests').send({ warehouseId: merkez, neededBy: istDay(3), note: 'Hafta sonu', lines: [{ productId: un, unitId: unit.kg, quantity: 10 }] }).expect(201);
    expect(req.body).toMatchObject({ no: 'T-00001', status: 'SUBMITTED', can: { decide: false } });
    const own = await api(A).post(`/purchasing/requests/${req.body.id}/approve`).send({}).expect(403);
    expect(own.body.message).toContain('Kendi açtığınız');
    await api(manager).post(`/purchasing/requests/${req.body.id}/reject`).send({}).expect(400);
    const ok = await api(manager).post(`/purchasing/requests/${req.body.id}/approve`).send({ note: 'Uygun' }).expect(201);
    expect(ok.body).toMatchObject({ status: 'APPROVED', decidedByName: 'İkinci Yetkili' });

    const missing = await api(A).post('/purchasing/requests/to-orders').send({ requestIds: [req.body.id] }).expect(400);
    expect(missing.body).toMatchObject({ code: 'SUPPLIER_REQUIRED', lineIds: [req.body.lines[0].id] });
    const made = await api(A)
      .post('/purchasing/requests/to-orders')
      .send({ requestIds: [req.body.id], suppliers: [{ requestLineId: req.body.lines[0].id, supplierId: supplier }] })
      .expect(201);
    expect(made.body.orders).toHaveLength(1);
    const order = made.body.orders[0];
    expect(order).toMatchObject({ no: 'S-00001', status: 'DRAFT', source: 'REQUEST', supplier: { id: supplier }, requests: [{ no: 'T-00001' }] });
    orderId = order.id;
    const after = await api(A).get(`/purchasing/requests/${req.body.id}`).expect(200);
    expect(after.body.status).toBe('ORDERED');
    expect(after.body.lines[0].order.no).toBe('S-00001');
    await api(A).post('/purchasing/requests/to-orders').send({ requestIds: [req.body.id] }).expect(409);
  });

  it('onay sınırının üstündeki siparişi açan kişi onaylayamaz; fiyat girilir, ikinci kişi onaylar', async () => {
    await api(A).put('/purchasing/settings').send({ businessId: A.businessId, approvalLimit: 10_000 }).expect(200);
    await api(A)
      .put(`/purchasing/orders/${orderId}`)
      .send({ expectedDate: istDay(2), lines: [{ productId: un, unitId: unit.kg, quantity: 10, unitPrice: 2_000 }] })
      .expect(200);
    const view = await api(A).get(`/purchasing/orders/${orderId}`).expect(200);
    expect(view.body).toMatchObject({ totalAmount: 20_000, approvalNeedsSecondPerson: true, can: { approve: false, edit: true } });
    const denied = await api(A).post(`/purchasing/orders/${orderId}/approve`).expect(403);
    expect(denied.body.code).toBe('FOUR_EYES');
    await api(A).post(`/purchasing/orders/${orderId}/receipts`).send({ lines: [{ orderLineId: view.body.lines[0].id, quantity: 1 }] }).expect(409);
    const approved = await api(manager).post(`/purchasing/orders/${orderId}/approve`).expect(201);
    expect(approved.body).toMatchObject({ status: 'APPROVED', approvedByName: 'İkinci Yetkili' });
    const sent = await api(A).post(`/purchasing/orders/${orderId}/send`).expect(201);
    expect(sent.body.status).toBe('SENT');
    const audit = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'purchase.%' ORDER BY created_at`, [A.accountId]);
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['purchase.request_created', 'purchase.request_decided', 'purchase.order_created', 'purchase.order_updated', 'purchase.order_approved', 'purchase.order_sent', 'purchase.settings_saved']),
    );
  });

  it('kısmi ve tam teslim stoğa girer; sipariş durumu ilerler', async () => {
    const line = (await api(A).get(`/purchasing/orders/${orderId}`).expect(200)).body.lines[0];
    const first = await api(A).post(`/purchasing/orders/${orderId}/receipts`).send({ lines: [{ orderLineId: line.id, quantity: 6 }] }).expect(201);
    expect(first.body).toMatchObject({ status: 'PARTIAL', lines: [{ receivedQuantity: 6, remaining: 4 }], receipt: { stockSkipped: false } });
    expect(await level(un)).toBe(6);
    const entry = await db.query(`SELECT supplier_id, note FROM stock_entries WHERE id = $1`, [first.body.receipt.stockEntryId]);
    expect(entry.rows[0].supplier_id).toBe(supplier);
    expect(entry.rows[0].note).toContain('S-00001');
    // İkinci teslim farklı fiyatla.
    const second = await api(A).post(`/purchasing/orders/${orderId}/receipts`).send({ lines: [{ orderLineId: line.id, quantity: 4, unitPrice: 2_100 }] }).expect(201);
    expect(second.body.status).toBe('RECEIVED');
    expect(await level(un)).toBe(10);
    expect(second.body.receipts).toHaveLength(2);
    await api(A).post(`/purchasing/orders/${orderId}/receipts`).send({ lines: [{ orderLineId: line.id, quantity: 1 }] }).expect(409);
  });

  it('fatura adaylarında fark uyarısı; farklı eşleme not ister; faturanın mükerrer stok girişi iptal edilir', async () => {
    const inv = await invoice([{ productId: un, quantity: 11, unitPrice: 2_200 }]);
    await api(manager).post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(un)).toBe(21); // fatura da stoğa soktu: mükerrer
    const cands = await api(A).get(`/purchasing/orders/${orderId}/match-candidates`).expect(200);
    expect(cands.body.items).toHaveLength(1);
    const c = cands.body.items[0];
    expect(c).toMatchObject({ invoiceId: inv, quantityDiff: true, priceDiff: true, coverage: 1 });
    expect(c.rows[0]).toMatchObject({ ordered: 10, received: 10, invoiced: 11, quantityDiff: 1, priceDiffPermille: 100, flags: ['QTY', 'PRICE'] });
    const noNote = await api(A).post(`/purchasing/orders/${orderId}/matches`).send({ invoiceId: inv }).expect(400);
    expect(noNote.body.code).toBe('DIFF_NOTE_REQUIRED');
    const m = await api(A).post(`/purchasing/orders/${orderId}/matches`).send({ invoiceId: inv, note: 'Fazla gelen 1 kg iade edilecek; fiyat zammı' }).expect(201);
    expect(m.body.match).toMatchObject({ stockEntryCancelled: true });
    expect(m.body.matches[0]).toMatchObject({ quantityDiff: true, priceDiff: true, note: expect.stringContaining('iade') });
    expect(await level(un)).toBe(10);
    // Eşli faturayı ikinci siparişe bağlamak ve eşli siparişin teslimini geri almak engellenir.
    await api(A).post(`/purchasing/orders/${orderId}/matches`).send({ invoiceId: inv, note: 'x' }).expect(409);
    const receiptId = m.body.receipts[0].id;
    await api(A).post(`/purchasing/receipts/${receiptId}/cancel`).send({ reason: 'Yanlış giriş' }).expect(409);
    const list = await api(A).get('/purchasing/orders').query({ status: 'UNMATCHED' }).expect(200);
    expect(list.body.items.map((o: any) => o.id)).not.toContain(orderId);
  });

  it('önce eşlenip sonra onaylanan fatura, teslimle stoğa girmiş malı ikinci kez sokmaz', async () => {
    const o = await api(manager).post('/purchasing/orders').send({ warehouseId: merkez, supplierId: supplier, lines: [{ productId: un, unitId: unit.kg, quantity: 2, unitPrice: 2_000 }] }).expect(201);
    expect(o.body).toMatchObject({ source: 'MANUAL', approvalNeedsSecondPerson: false });
    await api(manager).post(`/purchasing/orders/${o.body.id}/approve`).expect(201);
    const lineId = o.body.lines[0].id;
    await api(A).post(`/purchasing/orders/${o.body.id}/receipts`).send({ lines: [{ orderLineId: lineId, quantity: 2 }] }).expect(201);
    expect(await level(un)).toBe(12);
    const inv = await invoice([{ productId: un, quantity: 2, unitPrice: 2_000 }]);
    const m = await api(A).post(`/purchasing/orders/${o.body.id}/matches`).send({ invoiceId: inv }).expect(201);
    expect(m.body.match.stockEntryCancelled).toBe(false);
    await api(manager).post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(un)).toBe(12);
    const entries = await db.query(`SELECT count(*)::int AS n FROM stock_entries WHERE invoice_id = $1`, [inv]);
    expect(entries.rows[0].n).toBe(0);
  });

  it('teslim alınmış siparişten eşleme kaldırılırken uyarılır; korumayla yeniden onaylanan fatura malı ikinci kez sokmaz', async () => {
    const catId = (await api(A).get('/stock/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    const maya = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catId, name: 'Maya', unitId: unit.kg }).expect(201)).body.id;
    const o = await api(manager).post('/purchasing/orders').send({ warehouseId: merkez, supplierId: supplier, lines: [{ productId: maya, unitId: unit.kg, quantity: 3, unitPrice: 2_000 }] }).expect(201);
    await api(manager).post(`/purchasing/orders/${o.body.id}/approve`).expect(201);
    await api(A).post(`/purchasing/orders/${o.body.id}/receipts`).send({ lines: [{ orderLineId: o.body.lines[0].id, quantity: 3 }] }).expect(201);
    const before = await level(maya);
    const inv = await invoice([{ productId: maya, quantity: 3, unitPrice: 2_000 }]);
    const m = await api(A).post(`/purchasing/orders/${o.body.id}/matches`).send({ invoiceId: inv }).expect(201);
    await api(manager).post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(maya)).toBe(before);
    const matchId = m.body.matches[0].id;
    // Onaysız kaldırma: uyarı.
    const warn = await api(A).delete(`/purchasing/matches/${matchId}`).expect(409);
    expect(warn.body.code).toBe('UNMATCH_STOCK_WARNING');
    // Koru: eşleme kalkar, fatura geri alınıp yeniden onaylanınca stoğa girmez.
    const kept = await api(A).delete(`/purchasing/matches/${matchId}`).query({ confirm: 1, stock: 'KEEP' }).expect(200);
    expect(kept.body.stockGuard).toBe(true);
    await api(manager).post(`/finance/invoices/${inv}/unapprove`).send({ reason: 'Tutar düzeltilecek' }).expect(200);
    await api(manager).post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(maya)).toBe(before);
    expect((await db.query(`SELECT count(*)::int AS n FROM stock_entries WHERE invoice_id = $1 AND status = 'ACTIVE'`, [inv])).rows[0].n).toBe(0);
    // Korumayı kaldırınca (fatura bu siparişin değil) yeniden onayda stoğa girer.
    const again = await api(A).post(`/purchasing/orders/${o.body.id}/matches`).send({ invoiceId: inv }).expect(201);
    const released = await api(A).delete(`/purchasing/matches/${again.body.matches[0].id}`).query({ confirm: 1, stock: 'RELEASE' }).expect(200);
    expect(released.body.stockGuard).toBe(false);
    await api(manager).post(`/finance/invoices/${inv}/unapprove`).send({ reason: 'Yeniden' }).expect(200);
    await api(manager).post(`/finance/invoices/${inv}/approve`).expect(200);
    expect(await level(maya)).toBe(before + 3);
  });

  it('teslim geri alınınca stok ve sipariş durumu geri döner; teslimsiz kapatma iptaldir', async () => {
    const o = await api(manager).post('/purchasing/orders').send({ warehouseId: merkez, supplierId: supplier, lines: [{ productId: un, unitId: unit.kg, quantity: 3, unitPrice: 2_000 }] }).expect(201);
    await api(manager).post(`/purchasing/orders/${o.body.id}/approve`).expect(201);
    const r = await api(A).post(`/purchasing/orders/${o.body.id}/receipts`).send({ lines: [{ orderLineId: o.body.lines[0].id, quantity: 1 }] }).expect(201);
    expect(await level(un)).toBe(13);
    const back = await api(A).post(`/purchasing/receipts/${r.body.receipt.id}/cancel`).send({ reason: 'Yanlış depo' }).expect(201);
    expect(back.body).toMatchObject({ status: 'APPROVED', lines: [{ receivedQuantity: 0 }] });
    expect(await level(un)).toBe(12);
    const closed = await api(manager).post(`/purchasing/orders/${o.body.id}/close`).send({ reason: 'Tedarikçide yok' }).expect(201);
    expect(closed.body.status).toBe('CANCELLED');
  });

  it('sipariş önerisi gerekçesiyle gelir ve tek tıkla siparişe döner', async () => {
    await api(A).put(`/purchasing/schedules/${supplier}`).send({ businessId: A.businessId, weekdays: [1, 2, 3, 4, 5, 6, 7], leadDays: 1, minOrderAmount: 100_000 }).expect(200);
    const s = await api(A).get('/purchasing/suggestions').query({ warehouseId: merkez }).expect(200);
    const row = s.body.items.find((i: any) => i.product.id === seker);
    expect(row).toMatchObject({ urgency: 'CRITICAL', stock: 0, quantity: 20, supplier: null });
    expect(row.why.join(' ')).toContain('kritik seviye 5 kg');
    expect(row.why.join(' ')).toContain('Hedef azami seviye: 20 kg');
    expect(row.deviations.join(' ')).toContain('tedarikçi bulunamadı');
    // Un: seviye yok, tüketim yok → öneri yok.
    expect(s.body.items.find((i: any) => i.product.id === un)).toBeUndefined();
    const made = await api(A).post('/purchasing/suggestions/order').send({ warehouseId: merkez, lines: [{ productId: seker, supplierId: supplier, quantity: row.quantity }] }).expect(201);
    expect(made.body.orders[0]).toMatchObject({ source: 'SUGGESTION', status: 'DRAFT', expectedDate: istDay(1), lines: [{ quantity: 20 }] });
    const again = await api(A).get('/purchasing/suggestions').query({ warehouseId: merkez }).expect(200);
    const seker2 = again.body.items.find((i: any) => i.product.id === seker);
    expect(seker2.deviations.join(' ')).toContain('Taslak siparişte zaten 20 kg');
  });

  it('tedarikçi karnesi ve özet; Excel ve PDF; e-posta metni gönderilmez', async () => {
    const card = await api(A).get('/purchasing/scorecard').expect(200);
    const row = card.body.rows.find((r: any) => r.supplier.id === supplier);
    // Taslak ve iptal edilen sipariş karneye girmez; beklenen tarihi olmayan teslim zamanında sayımına girmez.
    expect(row).toMatchObject({ orders: 3, receivedOrders: 3, onTime: 1, late: 0, shortOrders: 0, diffMatches: 1, grade: expect.any(String) });
    expect(row.avgPriceDeviationPermille).toBeGreaterThan(0);
    const summary = await api(A).get('/purchasing/summary').expect(200);
    expect(summary.body).toMatchObject({ draftOrders: 1, topSuppliers: [expect.objectContaining({ supplier: { id: supplier, name: 'Değirmen Toptan' } })] });
    const xlsx = await api(A).get('/purchasing/scorecard/export').query({ format: 'xlsx' }).expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const csv = await api(A).get('/purchasing/orders/export').query({ format: 'csv' }).buffer(true).parse((res, cb) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => cb(null, d));
    });
    expect(csv.status).toBe(200);
    expect(String(csv.body)).toContain('S-00001');
    const pdf = await api(A).get(`/purchasing/orders/${orderId}/pdf`).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const msg = await api(A).get(`/purchasing/orders/${orderId}/message`).expect(200);
    expect(msg.body).toMatchObject({ to: 'siparis@degirmen.test', subject: expect.stringContaining('S-00001'), sent: true });
    expect(msg.body.body).toContain('Un');
    expect(msg.body.note).toContain('gönderilmez');
  });

  it('satırı ya da toplamı 21.474.836,47 TL üstündeki sipariş ve teslim anlaşılır 400 döner; sınırdaki geçer', async () => {
    const order = (lines: object[]) => api(A).post('/purchasing/orders').send({ warehouseId: merkez, supplierId: supplier, lines });
    const line = (quantity: number, unitPrice: number, productId = un) => ({ productId, unitId: unit.kg, quantity, unitPrice });
    const LIMIT = { code: 'DOCUMENT_AMOUNT_LIMIT', message: expect.stringContaining('21.474.836,47 TL sınırını aşıyor') };
    expect((await order([line(2, 2_000_000_000)]).expect(400)).body).toMatchObject({ ...LIMIT, message: expect.stringMatching(/^Un: /) });
    expect((await order([line(0.5, 3_000_000_000)]).expect(400)).body).toMatchObject(LIMIT);
    expect((await order([line(1, 2_000_000_000), line(1, 2_000_000_000, seker)]).expect(400)).body).toMatchObject(LIMIT);
    const top = (await order([line(1, 2_147_483_647)]).expect(201)).body;
    expect(top.totalAmount).toBe(2_147_483_647);
    expect((await api(A).put(`/purchasing/orders/${top.id}`).send({ lines: [line(3, 2_147_483_647)] }).expect(400)).body).toMatchObject(LIMIT);

    await api(manager).post(`/purchasing/orders/${top.id}/approve`).expect(201);
    const before = await level(un);
    const lineId = (await api(A).get(`/purchasing/orders/${top.id}`).expect(200)).body.lines[0].id;
    const over = await api(A).post(`/purchasing/orders/${top.id}/receipts`).send({ confirmPriceDeviation: true, lines: [{ orderLineId: lineId, quantity: 2 }] }).expect(400);
    expect(over.body).toMatchObject(LIMIT);
    const entry = await api(A).post('/stock/entries').send({ warehouseId: merkez, confirmPriceDeviation: true, lines: [line(2, 2_000_000_000)] }).expect(400);
    expect(entry.body).toMatchObject(LIMIT);
    expect(await level(un)).toBe(before);
    const en = await api(A).post('/stock/entries').set('Accept-Language', 'en').send({ warehouseId: merkez, confirmPriceDeviation: true, lines: [line(2, 2_000_000_000)] }).expect(400);
    expect(en.body.message).toBe('Un: the unit price or line amount exceeds the limit of 21.474.836,47 TL.');
  });

  it('küçük birimin fiyatı stok birimine çevrilince sütuna sığmıyorsa giriş aynı nedenle reddedilir', async () => {
    const gram = (unitPrice: number) => api(A).post('/stock/entries').send({ warehouseId: merkez, confirmPriceDeviation: true, lines: [{ productId: seker, unitId: unit.gr ?? unit.g, quantity: 1, unitPrice }] });
    const before = await level(seker);
    expect((await gram(2_000_000_000).expect(400)).body).toMatchObject({ code: 'DOCUMENT_AMOUNT_LIMIT', message: expect.stringMatching(/^Şeker: /) });
    expect(await level(seker)).toBe(before);
  });

  it('başka hesap siparişi, talebi ve faturayı göremez', async () => {
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).get(`/purchasing/orders/${orderId}`).expect(404);
    expect((await api(B, B).get('/purchasing/orders').expect(200)).body.items).toHaveLength(0);
    expect((await api(B, B).get('/purchasing/requests').query({ status: 'ALL' }).expect(200)).body.items).toHaveLength(0);
    const whB = (await api(B, B).get('/stock/warehouses').expect(200)).body.items[0].id;
    await api(B, B).post('/purchasing/orders').send({ warehouseId: whB, supplierId: supplier, lines: [{ productId: un, unitId: unit.kg, quantity: 1 }] }).expect(400);
    await api(B, B).post('/purchasing/requests').send({ warehouseId: merkez, lines: [{ productId: un, unitId: unit.kg, quantity: 1 }] }).expect(404);
  });
});
