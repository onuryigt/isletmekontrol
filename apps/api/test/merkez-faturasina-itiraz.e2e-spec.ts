/**
 * isletme-117: şube, merkezin faturasına kalem seçerek itiraz eder; kanıt ekler,
 * yazışır. Merkez kabul edince fark faturası iki tarafta kendiliğinden kesilir ve
 * şubenin merkeze borcu düşer. Tedarikçi faturasında iade ya da fark taslağı açılır.
 * isletme-118: şube ekstreye kendi bakiyesi, hatalı satırlar ve dosyayla itiraz eder.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { istanbulDay } from './saat-kit';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const M = '2026-11';

describe('merkez faturasına itiraz ve hesap mutabakatı', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let B: SignedUp;
  let sube: string;
  let baska: string;
  let mgr: { token: string };
  let other: { token: string };
  let hqUser: { token: string };
  let bill: { id: string; number: string; purchaseInvoiceId: string; salesInvoiceId: string };
  let lines: { lineId: string; productName: string; remainingTotal: number }[];
  const api = (p: { token: string } = A, account = A) => as(app, p.token, account.accountId);
  const { race, row } = raceKit(() => db, () => holder);

  async function invite(roleName: string, units: object[], name: string) {
    const role = (await api().get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api().post('/invitations').send({ email: uniqueEmail('itr'), roleId: role.id, units }).expect(201);
    const res = await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    return { token: res.body.accessToken as string };
  }
  const inbox = async (u: { token: string }, kind: string) => (await api(u).get('/notifications').expect(200)).body.items.filter((n: any) => n.kind === kind);
  const closing = async () => (await api().get(`/franchise-office/branches/${sube}/statement`).query({ from: '2026-11-01', to: today() }).expect(200)).body;
  const resolve = (id: string, body: object, who: { token: string } = A) => api(who).post(`/finance/invoice-disputes/${id}/resolve`).send(body);
  const issue = async (branchId = sube) => {
    await api().post('/franchise-office/bills/generate').send({ month: M, branchIds: [branchId] }).expect(200);
    const draft = (await api().get('/franchise-office/bills').query({ month: M, status: 'DRAFT' }).expect(200)).body.find((b: any) => b.branchId === branchId);
    return { id: draft.id, ...(await api().post(`/franchise-office/bills/${draft.id}/issue`).expect(200)).body };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'İtiraz Zinciri');
    B = await signup(app, 'Komşu Zincir');
    for (const m of ['FINANCE', 'STOCK']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    sube = (await api().post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    baska = (await api().post('/branches').send({ businessId: A.businessId, name: 'Beşiktaş' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: sube }], 'Müdür Kadıköy');
    other = await invite('Şube Müdürü', [{ branchId: baska }], 'Müdür Beşiktaş');
    hqUser = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Merkez Muhasebe');
    await api().put('/franchise-office/settings').send({ hqBranchId: A.branchId, vatRate: 20 }).expect(200);
    for (const [branchId, name, amount] of [[sube, 'Pazarlama payı', 10_000], [sube, 'Yazılım hizmeti', 5_001], [baska, 'Pazarlama payı', 9_000]] as const)
      await api().post('/franchise-office/fees').send({ branchId, kind: 'SERVICE', name, basis: 'FIXED', amount, validFrom: '2026-01-01' }).expect(201);
    bill = await issue();
    lines = (await api(mgr).get(`/finance/invoices/${bill.purchaseInvoiceId}/returnable`).expect(200)).body.lines;
  });
  afterAll(async () => {
    await db?.end();
    await holder?.end();
    await app?.close();
  });

  it('itirazı şube kendi alış faturasından açar; kalem, sebep ve tutar denetlenir', async () => {
    const view = (await api(mgr).get(`/finance/invoices/${bill.purchaseInvoiceId}/disputes`).expect(200)).body;
    expect(view).toMatchObject({ acceptsLines: true, canDispute: true, canResolve: false, items: [] });
    expect(view.reasons.length).toBeGreaterThan(12);
    expect(view.reasons.find((r: any) => r.code === 'DAMAGED')).toMatchObject({ needsFile: true });
    const open = (body: object, who = mgr) => api(who).post(`/finance/invoices/${bill.purchaseInvoiceId}/disputes`).send({ raisedBy: 'US', ...body });
    const [first] = lines;
    await open({ reasonCode: 'PRICE_DIFFERENT', lines: [{ lineId: first.lineId, amount: first.remainingTotal + 1 }], reason: 'Çok yüksek' }).expect(400);
    await open({ reasonCode: 'PRICE_DIFFERENT', lines: [{ lineId: first.lineId, amount: 100 }] }).expect(400);
    await open({ reasonCode: 'YOK', lines: [{ lineId: first.lineId, amount: 100 }] }).expect(400);
    await open({ reasonCode: 'DUPLICATE', lines: [{ lineId: bill.id, amount: 100 }] }).expect(400);
    await open({ reasonCode: 'DUPLICATE', lines: [{ lineId: first.lineId, amount: 100 }, { lineId: first.lineId, amount: 100 }] }).expect(400);
    await open({ reasonCode: 'DUPLICATE', lines: [{ lineId: first.lineId, amount: 100 }] }, other).expect(403);
    // Merkez kendi satış faturasından şube adına itiraz açamaz.
    expect((await api().post(`/finance/invoices/${bill.salesInvoiceId}/disputes`).send({ raisedBy: 'PARTY', reason: 'Şube aradı' }).expect(409)).body.code).toBe('DISPUTE_WRONG_SIDE');
  });

  let disputeId: string;
  it('kanıt isteyen sebepte dosya eklenmeden kabul edilmez; iki taraf yazışır, dosyayı yetkili görür', async () => {
    const [first] = lines;
    const d = (await api(mgr).post(`/finance/invoices/${bill.purchaseInvoiceId}/disputes`).send({ raisedBy: 'US', reasonCode: 'QUALITY', lines: [{ lineId: first.lineId, amount: 4_001 }] }).expect(201)).body;
    disputeId = d.id;
    expect(d).toMatchObject({ internal: true, amount: 4_001, reasonCode: 'QUALITY', needsFile: true, evidenceMissing: true, files: [], messages: [], lines: [{ lineId: first.lineId, productName: first.productName, amount: 4_001 }] });
    expect(d.reason).toBe(d.reasonLabel);
    // Merkez bildirimle öğrenir, kendi satış faturasında ve listesinde görür.
    expect(await inbox(hqUser, 'FINANCE_INVOICE_DISPUTED')).toEqual([expect.objectContaining({ entityId: bill.salesInvoiceId, entityType: 'INVOICE' })]);
    expect(await inbox(other, 'FINANCE_INVOICE_DISPUTED')).toEqual([]);
    const hq = (await api(hqUser).get(`/finance/invoices/${bill.salesInvoiceId}/disputes`).expect(200)).body;
    expect(hq).toMatchObject({ canDispute: false, canResolve: true, open: { id: disputeId } });
    expect((await api(hqUser).get('/finance/invoice-disputes').expect(200)).body.items.map((x: any) => x.id)).toEqual([disputeId]);
    expect((await api(other).get('/finance/invoice-disputes').expect(200)).body.items).toEqual([]);

    expect((await resolve(disputeId, { outcome: 'ACCEPTED', note: 'Haklısınız' }, hqUser).expect(409)).body.code).toBe('DISPUTE_EVIDENCE_MISSING');
    await resolve(disputeId, { outcome: 'ACCEPTED', note: 'Kendim kabul' }, mgr).expect(403);

    const file = (await api(mgr).post(`/finance/invoice-disputes/${disputeId}/files`).attach('file', PNG, 'kanit.png').expect(201)).body;
    expect(file).toMatchObject({ mimeType: 'image/png', fileName: 'kanit.png', uploadedByName: 'Müdür Kadıköy' });
    await api(mgr).post(`/finance/invoice-disputes/${disputeId}/files`).attach('file', Buffer.from('merhaba'), 'a.png').expect(400);
    await api(other).get(`/finance/invoice-disputes/${disputeId}/files/${file.id}`).expect(403);
    await api(B, B).get(`/finance/invoice-disputes/${disputeId}/files/${file.id}`).expect(404);
    expect((await api(hqUser).get(`/finance/invoice-disputes/${disputeId}/files/${file.id}`).expect(200)).body).toEqual(PNG);
    await api(hqUser).delete(`/finance/invoice-disputes/${disputeId}/files/${file.id}`).expect(403);

    await api(hqUser).post(`/finance/invoice-disputes/${disputeId}/messages`).send({ body: 'Hangi kampanya?' }).expect(201);
    expect(await inbox(mgr, 'FINANCE_INVOICE_DISPUTE_MESSAGE')).toEqual([expect.objectContaining({ entityId: bill.purchaseInvoiceId })]);
    const after = (await api(mgr).post(`/finance/invoice-disputes/${disputeId}/messages`).send({ body: 'Kasım kampanyası' }).expect(201)).body;
    expect(after.messages.map((m: any) => [m.side, m.body, m.byName])).toEqual([['ISSUER', 'Hangi kampanya?', 'Merkez Muhasebe'], ['RAISER', 'Kasım kampanyası', 'Müdür Kadıköy']]);
    await api(other).post(`/finance/invoice-disputes/${disputeId}/messages`).send({ body: 'x' }).expect(403);
  });

  it('kabulde fark faturası iki tarafta kesilir, borç düşer; aynı anda iki kabul tek belge keser', async () => {
    const before = await closing();
    const answers = await race(row('ledger_invoice_disputes', disputeId), () => resolve(disputeId, { outcome: 'ACCEPTED', note: 'Kabul' }, hqUser), () => resolve(disputeId, { outcome: 'ACCEPTED', note: 'Kabul' }));
    expect(codes(answers).sort()).toEqual([200, 409]);
    const done = answers.find((a) => a.status === 200)!.body;
    expect(done).toMatchObject({ status: 'ACCEPTED', settlement: 'PRICE_DIFFERENCE', acceptedAmount: 4_001, followUp: null });
    const docs = (await db.query(`SELECT id, kind::text, status::text, is_return, return_of_id, return_source, grand_total, vat_total, document_no, franchise_fee_bill_id FROM ledger_invoices WHERE return_source = 'DIFFERENCE' AND account_id = $1 ORDER BY kind::text`, [A.accountId])).rows;
    const same = { status: 'APPROVED', is_return: true, return_source: 'DIFFERENCE', grand_total: 4_001, vat_total: 667, document_no: `${bill.number}-F1`, franchise_fee_bill_id: bill.id };
    expect(docs).toEqual([
      { ...same, id: done.settlementInvoiceId, kind: 'PURCHASE', return_of_id: bill.purchaseInvoiceId },
      { ...same, id: done.counterSettlementInvoiceId, kind: 'SALES', return_of_id: bill.salesInvoiceId },
    ]);
    const after = await closing();
    expect(after.closing).toBe(before.closing - 4_001);
    expect(after.lines.at(-1)).toMatchObject({ kind: 'FEE_BILL', credit: 4_001, reference: `${bill.number}-F1` });
    expect(await inbox(mgr, 'FINANCE_INVOICE_DISPUTE_DECIDED')).toEqual([expect.objectContaining({ entityId: bill.purchaseInvoiceId })]);
    // Yevmiye çift yazmaz: fark yalnız iki belgeden gelir ve defter dengededir.
    const j = (await api().get('/accounting/journal').query({ businessId: A.businessId, from: istanbulDay(Date.now() - 30 * 24 * 3_600_000), to: today() }).expect(200)).body;
    expect(j.entries.filter((e: any) => e.documentNo === `${bill.number}-F1`)).toHaveLength(2);
    expect(j.totals.debit).toBe(j.totals.credit);
    // Belge elle iptal edilemez; miktar geri gitmiş sayılmaz, kalan tutar düşer.
    await api().post(`/finance/invoices/${done.settlementInvoiceId}/cancel`).send({ reason: 'deneme' }).expect(409);
    const left = (await api(mgr).get(`/finance/invoices/${bill.purchaseInvoiceId}/returnable`).expect(200)).body;
    expect(left.lines[0]).toMatchObject({ remainingQuantity: 1, remainingTotal: lines[0].remainingTotal - 4_001 });
    expect(left.remainingTotal).toBe(left.grandTotal - 4_001);
    // Kapanan itiraza dosya ya da mesaj eklenmez.
    await api(mgr).post(`/finance/invoice-disputes/${disputeId}/messages`).send({ body: 'geç' }).expect(409);
    await api(mgr).post(`/finance/invoice-disputes/${disputeId}/files`).attach('file', PNG, 'k.png').expect(409);
  });

  it('merkez itirazın bir kısmını kabul edebilir; ücret faturası iptal olunca fark da iptal olur', async () => {
    const open = (body: object) => api(mgr).post(`/finance/invoices/${bill.purchaseInvoiceId}/disputes`).send({ raisedBy: 'US', ...body });
    // Önceki farktan sonra kalan sınırdır.
    await open({ reasonCode: 'DUPLICATE', lines: [{ lineId: lines[0].lineId, amount: lines[0].remainingTotal }] }).expect(400);
    const d = (await open({ reasonCode: 'NOT_RECEIVED', lines: [{ lineId: lines[1].lineId }] }).expect(201)).body;
    expect(d.amount).toBe(lines[1].remainingTotal);
    await resolve(d.id, { outcome: 'ACCEPTED', note: 'Yarısı', lines: [{ lineId: lines[1].lineId, amount: d.amount + 1 }] }).expect(400);
    const r = (await resolve(d.id, { outcome: 'ACCEPTED', note: 'Yarısı', lines: [{ lineId: lines[1].lineId, amount: 3_000 }] }).expect(200)).body;
    expect(r).toMatchObject({ acceptedAmount: 3_000, amount: d.amount });
    await api().post(`/franchise-office/bills/${bill.id}/void`).send({ reason: 'Yeniden kesilecek' }).expect(200);
    expect((await closing()).closing).toBe(0);
    expect((await db.query(`SELECT DISTINCT status::text FROM ledger_invoices WHERE franchise_fee_bill_id = $1`, [bill.id])).rows).toEqual([{ status: 'CANCELLED' }]);
  });

  it('faturanın tamamına itiraz: bütün tutar geri döner; reddedilen itiraz bakiyeyi değiştirmez', async () => {
    const b = await issue();
    const total = b.grandTotal;
    const no = (await api(mgr).post(`/finance/invoices/${b.purchaseInvoiceId}/disputes`).send({ raisedBy: 'US', reason: 'Bu ay kapalıydık' }).expect(201)).body;
    await resolve(no.id, { outcome: 'REJECTED', note: 'Sözleşmede var' }, hqUser).expect(200);
    expect((await closing()).closing).toBe(total);
    const yes = (await api(mgr).post(`/finance/invoices/${b.purchaseInvoiceId}/disputes`).send({ raisedBy: 'US', reason: 'Belgeleri ekledik' }).expect(201)).body;
    await resolve(yes.id, { outcome: 'ACCEPTED', note: 'Tamam' }, hqUser).expect(200);
    expect((await closing()).closing).toBe(0);
    expect((await api(mgr).post(`/finance/invoices/${b.purchaseInvoiceId}/disputes`).send({ raisedBy: 'US', reason: 'Bir daha', amount: 1 }).expect(400)).body.message).toBeTruthy();
  });

  it('tedarikçi faturasında kabul, seçilen kalemlerden iade ya da fark faturası taslağı açar', async () => {
    const supplier = (await api().post('/finance/parties').send({ businessId: A.businessId, name: 'Toptancı', isSupplier: true }).expect(201)).body.id;
    const make = async (no: string) => {
      const inv = (await api().post('/finance/invoices').send({ branchId: sube, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: no, documentDate: today(), lines: [{ productName: 'Un', quantity: 10, unit: 'kg', unitPrice: 1_000, vatRate: 1 }] }).expect(201)).body;
      await api().post(`/finance/invoices/${inv.id}/approve`).send({}).expect(200);
      return { id: inv.id as string, lineId: (await api().get(`/finance/invoices/${inv.id}/returnable`).expect(200)).body.lines[0].lineId as string };
    };
    const one = await make('T-1');
    await api(mgr).post(`/finance/invoices/${one.id}/disputes`).send({ raisedBy: 'US', reasonCode: 'MISSING_QUANTITY', lines: [{ lineId: one.lineId, quantity: 11 }] }).expect(400);
    const d = (await api(mgr).post(`/finance/invoices/${one.id}/disputes`).send({ raisedBy: 'US', reasonCode: 'MISSING_QUANTITY', lines: [{ lineId: one.lineId, quantity: 2 }] }).expect(201)).body;
    expect(d).toMatchObject({ internal: false, amount: 2_020, lines: [{ quantity: 2, amount: 2_020 }] });
    await resolve(d.id, { outcome: 'ACCEPTED', note: 'İade kesilecek', settlement: 'RETURN' }).expect(400);
    const back = (await resolve(d.id, { outcome: 'ACCEPTED', note: 'İade kesilecek', settlement: 'RETURN', documentNo: 'I-1' }).expect(200)).body;
    const ret = (await api().get(`/finance/invoices/${back.settlementInvoiceId}`).expect(200)).body;
    expect(ret).toMatchObject({ status: 'DRAFT', isReturn: true, grandTotal: 2_020, documentNo: 'I-1' });

    const two = await make('T-2');
    const p = (await api(mgr).post(`/finance/invoices/${two.id}/disputes`).send({ raisedBy: 'US', reasonCode: 'PRICE_DIFFERENT', reason: 'Anlaşma 9 TL', lines: [{ lineId: two.lineId, amount: 1_010 }] }).expect(201)).body;
    const diff = (await resolve(p.id, { outcome: 'ACCEPTED', note: 'Fark kesilecek', settlement: 'PRICE_DIFFERENCE', documentNo: 'F-1' }).expect(200)).body;
    await api().post(`/finance/invoices/${diff.settlementInvoiceId}/approve`).send({}).expect(200);
    // Farktan sonra iade edilen mal yeni fiyatından döner.
    const half = (await api().post(`/finance/invoices/${two.id}/returns`).send({ documentNo: 'I-2', documentDate: today(), lines: [{ lineId: two.lineId, quantity: 5 }] }).expect(201)).body;
    expect(half.grandTotal).toBe(4_545);
    // Eski ekran yalnız sonucu gönderir: belge açılmaz, ne yapılacağı yazılır.
    const old = (await api(mgr).post(`/finance/invoices/${two.id}/disputes`).send({ raisedBy: 'US', reason: 'Eski ekran', amount: 100 }).expect(201)).body;
    expect((await resolve(old.id, { outcome: 'ACCEPTED', note: 'Tamam' }).expect(200)).body).toMatchObject({ settlement: null, settlementInvoiceId: null, followUp: expect.any(String) });
  });

  it('faturalı transferde de itiraz edilir: iki tarafa fark kesilir, transfer iptal olunca o da iptal olur', async () => {
    const kg = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const whs = (await api().get('/stock/warehouses').expect(200)).body.items;
    const depo = (branchId: string) => whs.find((w: any) => w.branchId === branchId && w.isSales).id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const productId = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Kahve', code: 'KHV', unitId: kg, type: 'RAW' }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: depo(A.branchId), lines: [{ productId, quantity: 50, unitId: kg, unitPrice: 10_000 }] }).expect(201);
    const t = (await api().post('/stock/transfers').send({ sourceWarehouseId: depo(A.branchId), targetWarehouseId: depo(sube), lines: [{ productId, quantity: 10, unitId: kg }], receiveNow: true }).expect(201)).body;
    await api().post(`/stock/transfers/${t.id}/invoice`).send({}).expect(200);
    const id = (await db.query(`SELECT id FROM ledger_invoices WHERE stock_transfer_id = $1 AND kind = 'PURCHASE'`, [t.id])).rows[0].id;
    const lineId = (await api(mgr).get(`/finance/invoices/${id}/returnable`).expect(200)).body.lines[0].lineId;
    const debt = (await closing()).closing;
    const d = (await api(mgr).post(`/finance/invoices/${id}/disputes`).send({ raisedBy: 'US', reasonCode: 'MISSING_QUANTITY', lines: [{ lineId, quantity: 2 }] }).expect(201)).body;
    expect(d).toMatchObject({ internal: true, counterBranchId: A.branchId });
    await resolve(d.id, { outcome: 'ACCEPTED', note: 'Tamam', settlement: 'RETURN' }, hqUser).expect(409);
    const done = (await resolve(d.id, { outcome: 'ACCEPTED', note: 'Tamam' }, hqUser).expect(200)).body;
    // Transfer faturası merkez carisine hiç yazılmamıştı; fark da yazılmaz.
    expect((await closing()).closing).toBe(debt);
    const docs = async () => (await db.query(`SELECT kind::text, status::text, grand_total FROM ledger_invoices WHERE id = ANY($1::uuid[]) ORDER BY kind::text`, [[done.settlementInvoiceId, done.counterSettlementInvoiceId]])).rows;
    expect(await docs()).toEqual([{ kind: 'PURCHASE', status: 'APPROVED', grand_total: d.amount }, { kind: 'SALES', status: 'APPROVED', grand_total: d.amount }]);
    await api().post(`/stock/transfers/${t.id}/cancel`).send({ reason: 'Yanlış depo' }).expect(200);
    expect((await docs()).map((x: any) => x.status)).toEqual(['CANCELLED', 'CANCELLED']);
  });

  it('ekstre: şube kendi bakiyesini, hatalı satırları ve dosyayı ekler; merkez farkı görür', async () => {
    const e = (await api().post('/franchise-office/entries').send({ branchId: sube, kind: 'CHARGE', entryDate: '2026-11-10', amount: 7_000, description: 'Eğitim' }).expect(201)).body;
    const foreign = (await api().post('/franchise-office/entries').send({ branchId: baska, kind: 'CHARGE', entryDate: '2026-11-10', amount: 7_000, description: 'Eğitim' }).expect(201)).body;
    const range = { from: '2026-11-01', to: '2026-11-30' };
    const url = `/franchise-office/branches/${sube}/statement`;
    const bal = (await api(mgr).get(url).query(range).expect(200)).body.closing;
    const answer = (body: object) => api(mgr).put(`${url}/answer`).send({ ...range, ...body });
    await answer({ status: 'DISPUTED' }).expect(400);
    await answer({ status: 'DISPUTED', entryIds: [foreign.id] }).expect(400);
    await answer({ status: 'CONFIRMED', reportedBalance: 5 }).expect(400);
    await api(mgr).post(`${url}/files`).query(range).attach('file', PNG, 'ekstre.png').expect(409);
    await answer({ status: 'DISPUTED', reportedBalance: bal - 7_000, entryIds: [e.id] }).expect(200);
    const file = (await api(mgr).post(`${url}/files`).query(range).attach('file', PNG, 'ekstre.png').expect(201)).body;
    await api().post(`${url}/files`).query(range).attach('file', PNG, 'x.png').expect(403);
    const s = (await api().get(url).query(range).expect(200)).body;
    expect(s).toMatchObject({ acceptsReportedBalance: true, ack: { status: 'DISPUTED', reportedBalance: bal - 7_000, difference: -7_000, entryIds: [e.id], files: [{ id: file.id, fileName: 'ekstre.png' }] } });
    expect(s.lines.find((l: any) => l.id === e.id).disputed).toBe(true);
    expect((await api().get(`${url}/files/${file.id}`).expect(200)).body).toEqual(PNG);
    await api(other).get(`${url}/files/${file.id}`).expect(403);
    expect(await inbox(hqUser, 'FINANCE_STATEMENT_DISPUTED')).toEqual([]);
    expect(await inbox(A, 'FINANCE_STATEMENT_DISPUTED')).toEqual([expect.objectContaining({ entityId: sube })]);
  });

  it('hesap yalıtımı: başka hesap itirazı göremez, sonuçlandıramaz', async () => {
    await resolve(disputeId, { outcome: 'REJECTED', note: 'yok' }, B).expect(403);
    await as(app, B.token, B.accountId).post(`/finance/invoice-disputes/${disputeId}/resolve`).send({ outcome: 'REJECTED', note: 'yok' }).expect(404);
    const n = await db.query(`SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('ledger_dispute_messages','finance_case_files') AND relrowsecurity AND relforcerowsecurity`);
    expect(n.rows[0].n).toBe(2);
  });
});
