/**
 * cari2: belgeyi başka şubeye taşıma, belge / irsaliye PDF'i ve tahsilatta
 * iskonto (bakiye, açık tutar, eşleme sınırı, gider kaydı, onay kaldırmada
 * geri alma).
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { vknCheckDigit } from '../src/finance/ledger';
import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const vkn = () => {
  const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
  return `${first}${vknCheckDigit(first)}`;
};
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('cari2: şubeye taşıma, belge PDF i, tahsilatta iskonto', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let bm: { token: string };
  let supplierId: string;
  let customerId: string;
  let docNo = 0;
  const D2 = istDay(2);
  const D1 = istDay(1);

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const line = (productName: string, quantity: number, unitPrice: number, vatRate = 0) => ({ productName, quantity, unit: 'adet', unitPrice, vatRate });
  const create = async (body: object, p: { token: string } = A) => (await api(p).post('/finance/invoices').send(body).expect(201)).body;
  const approve = async (id: string) => (await api(A).post(`/finance/invoices/${id}/approve`).expect(200)).body;
  const invoice = async (id: string) => (await api(A).get(`/finance/invoices/${id}`).expect(200)).body;
  const party = async (id: string) => (await api(A).get(`/finance/parties/${id}`).expect(200)).body;
  const purchase = (over: object = {}) => ({
    branchId: A.branchId,
    kind: 'PURCHASE',
    partyType: 'SUPPLIER',
    partyId: supplierId,
    documentNo: `C2-${++docNo}`,
    documentDate: D2,
    lines: [line('Un', 10, 5_000)],
    ...over,
  });

  beforeAll(async () => {
    app = await createTestApp({ mail: new MemoryMailSender() });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Cari İki Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const roleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Şube Müdürü').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('cari2'), roleId, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Müdür Merkez', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    bm = { token: acc.body.accessToken };
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Toptancı Cari İki', taxId: vkn() }).expect(201)).body.id;
    customerId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kurumsal Müşteri Cari İki', isCustomer: true, isSupplier: false, taxId: vkn() }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  // -------------------------------------------------------------------------
  describe('belgeyi başka şubeye taşıma', () => {
    it('taslak belge taşınır; iki şubede yetki ister; denetim kaydı eski / yeni şube ve gerekçeyi yazar', async () => {
      const doc = await create(purchase(), bm);
      expect(doc.can.moveBranch).toBe(true);
      // Yalnız Merkez'de yetkili müdür Kadıköy'e taşıyamaz.
      await api(bm).post(`/finance/invoices/${doc.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Yanlış şubeye girildi' }).expect(403);
      // Gerekçe zorunlu.
      await api(A).post(`/finance/invoices/${doc.id}/move-branch`).send({ branchId: kadikoyId, reason: 'x' }).expect(400);
      await api(A).post(`/finance/invoices/${doc.id}/move-branch`).send({ branchId: A.branchId, reason: 'Aynı şube' }).expect(400);
      const moved = await api(A).post(`/finance/invoices/${doc.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Yanlış şubeye girildi' }).expect(200);
      expect(moved.body).toMatchObject({ branchId: kadikoyId, branchName: 'Kadıköy', status: 'DRAFT', warehouseCleared: false });
      const log = (await auditActions('ledger.invoice_branch_moved')).find((l) => l.entityId === doc.id);
      expect(log.meta).toMatchObject({ fromBranchId: A.branchId, toBranchId: kadikoyId, toBranchName: 'Kadıköy', reason: 'Yanlış şubeye girildi', documentNo: doc.documentNo });
      // Merkez müdürü artık belgeyi göremez (şube kapsamı).
      await api(bm).get(`/finance/invoices/${doc.id}`).expect(403);
    });

    it('onay bekleyen ve reddedilen belge taşınır; onaylı ve iptal edilen belge açık nedenle engellenir', async () => {
      const pending = await create({ ...purchase(), submit: true });
      expect(pending.status).toBe('PENDING');
      await api(A).post(`/finance/invoices/${pending.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Kadıköy alımı' }).expect(200);
      await api(A).post(`/finance/invoices/${pending.id}/reject`).send({ reason: 'Tutar yanlış' }).expect(200);
      const back = await api(A).post(`/finance/invoices/${pending.id}/move-branch`).send({ branchId: A.branchId, reason: 'Geri Merkez' }).expect(200);
      expect(back.body.status).toBe('REJECTED');

      const approved = await create(purchase());
      await approve(approved.id);
      expect((await invoice(approved.id)).can.moveBranch).toBe(false);
      const blocked = await api(A).post(`/finance/invoices/${approved.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Deneme taşıma' }).expect(409);
      expect(blocked.body.message).toMatch(/önce onayı kaldırın/);
      await api(A).post(`/finance/invoices/${approved.id}/cancel`).send({ reason: 'İptal deneme' }).expect(200);
      const cancelled = await api(A).post(`/finance/invoices/${approved.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Deneme taşıma' }).expect(409);
      expect(cancelled.body.message).toMatch(/İptal/);
    });

    it('şubeler arası belge karşı şubeye taşınamaz; transfer belgesi taşınamaz; başka hesabın şubesi reddedilir', async () => {
      const third = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id as string;
      const internal = await create({ branchId: A.branchId, kind: 'DISPATCH', partyType: 'BRANCH', counterBranchId: kadikoyId, documentNo: `IR-${++docNo}`, documentDate: D2, lines: [line('Un', 5, 0)] });
      const toCounter = await api(A).post(`/finance/invoices/${internal.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Karşı şubeye' }).expect(400);
      expect(toCounter.body.message).toMatch(/karşı şube/);
      await api(A).post(`/finance/invoices/${internal.id}/move-branch`).send({ branchId: third, reason: 'Moda sevki' }).expect(200);

      const transfer = await create(purchase());
      await db.query(`UPDATE ledger_invoices SET stock_transfer_id = gen_random_uuid() WHERE id = $1`, [transfer.id]);
      const locked = await api(A).post(`/finance/invoices/${transfer.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Transfer belgesi' }).expect(409);
      expect(locked.body.message).toMatch(/transfer/);

      const other = await create(purchase());
      const res = await api(A).post(`/finance/invoices/${other.id}/move-branch`).send({ branchId: B.branchId, reason: 'Başka hesap' });
      expect([403, 404]).toContain(res.status);
    });

    it('eski şubenin deposu seçiliyse temizlenir; hedef şubenin deposu korunur', async () => {
      const merkezW = (
        await db.query(`INSERT INTO stock_warehouses (id, account_id, business_id, branch_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Merkez Depo C2', now()) RETURNING id`, [A.accountId, A.businessId, A.branchId])
      ).rows[0].id as string;
      const kadikoyW = (
        await db.query(`INSERT INTO stock_warehouses (id, account_id, business_id, branch_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 'Kadıköy Depo C2', now()) RETURNING id`, [A.accountId, A.businessId, kadikoyId])
      ).rows[0].id as string;
      const a = await create(purchase({ stockWarehouseId: merkezW }));
      const movedA = await api(A).post(`/finance/invoices/${a.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Depo deneme' }).expect(200);
      expect(movedA.body).toMatchObject({ warehouseCleared: true, stockWarehouseId: null });
      // Başka şubenin deposu artık seçilemez; eski kayıtta kalmışsa hedef şubeninki korunur.
      const wrong = await api(A).post('/finance/invoices').send(purchase({ stockWarehouseId: kadikoyW })).expect(400);
      expect(wrong.body.message).toBe('Depo belgenin şubesine ait değil. Belgenin şubesindeki bir depoyu seçin.');
      const b = await create(purchase());
      await api(A).patch(`/finance/invoices/${b.id}`).send({ stockWarehouseId: kadikoyW }).expect(400);
      await db.query('UPDATE ledger_invoices SET stock_warehouse_id = $1 WHERE id = $2', [kadikoyW, b.id]);
      const movedB = await api(A).post(`/finance/invoices/${b.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Depo deneme' }).expect(200);
      expect(movedB.body).toMatchObject({ warehouseCleared: false, stockWarehouseId: kadikoyW });
    });

    it('taşınıp onaylanan gider faturasının gider kaydı yeni şubeye yazılır', async () => {
      const cat = (await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id as string;
      const doc = await create(purchase({ expenseCategoryId: cat }));
      await approve(doc.id);
      await api(A).post(`/finance/invoices/${doc.id}/unapprove`).send({ reason: 'Şube yanlış' }).expect(200);
      await api(A).post(`/finance/invoices/${doc.id}/move-branch`).send({ branchId: kadikoyId, reason: 'Şube yanlış' }).expect(200);
      await approve(doc.id);
      const exp = await db.query(`SELECT branch_id, deleted_at FROM expenses WHERE invoice_id = $1`, [doc.id]);
      expect(exp.rows[0]).toMatchObject({ branch_id: kadikoyId, deleted_at: null });
    });
  });

  // -------------------------------------------------------------------------
  describe('belge PDF i', () => {
    it('irsaliye PDF i iner (fiyatsız sevk belgesi); fatura ve tahsilat da iner; başka hesap göremez', async () => {
      const dispatch = await create({ branchId: A.branchId, kind: 'DISPATCH', partyType: 'CUSTOMER', partyId: customerId, documentNo: `IRS-${++docNo}`, documentDate: D1, lines: [line('Simit', 40, 0), line('Poğaça', 25, 0)] });
      const res = await api(A).get(`/finance/invoices/${dispatch.id}/pdf`).buffer(true).parse(binary).expect(200);
      expect(res.headers['content-type']).toMatch(/application\/pdf/);
      expect(res.headers['content-disposition']).toMatch(/irsaliye-irs-/);
      expect((res.body as Buffer).length).toBeGreaterThan(1000);
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

      const sale = await create({ branchId: A.branchId, kind: 'SALES', partyType: 'CUSTOMER', partyId: customerId, documentNo: `SF-${++docNo}`, documentDate: D1, lines: [line('Catering', 1, 25_000, 10)] });
      const salePdf = await api(A).get(`/finance/invoices/${sale.id}/pdf`).buffer(true).parse(binary).expect(200);
      expect((salePdf.body as Buffer).length).toBeGreaterThan(1000);
      await api(B, B).get(`/finance/invoices/${dispatch.id}/pdf`).expect(404);
      const exported = (await auditActions('report.exported')).filter((l) => l.entityId === 'ledger-invoice-pdf');
      expect(exported.length).toBeGreaterThanOrEqual(2);
    });
  });

  // -------------------------------------------------------------------------
  describe('tahsilatta iskonto', () => {
    let saleId: string;
    let collectionId: string;
    const TOTAL = 100_000;

    it('doğrulama: eksi iskonto, faturada iskonto ve seçilen açık tutarı aşan toplam reddedilir', async () => {
      const sale = await create({ branchId: A.branchId, kind: 'SALES', partyType: 'CUSTOMER', partyId: customerId, documentNo: `SF-${++docNo}`, documentDate: D2, lines: [line('Hizmet', 10, 10_000)] });
      saleId = sale.id;
      expect(sale.grandTotal).toBe(TOTAL);
      await approve(saleId);
      const before = (await party(customerId)).receivable;
      expect(before).toBeGreaterThanOrEqual(TOTAL);
      const body = { branchId: A.branchId, kind: 'COLLECTION', partyType: 'CUSTOMER', partyId: customerId, documentDate: D1, paymentMethod: 'BANK_TRANSFER' };
      await api(A).post('/finance/invoices').send({ ...body, amount: 95_000, settlementDiscount: -1 }).expect(400);
      const over = await api(A)
        .post('/finance/invoices')
        .send({ ...body, amount: 95_000, settlementDiscount: 10_000, allocations: [{ invoiceId: saleId, amount: TOTAL }] })
        .expect(400);
      expect(over.body.message).toMatch(/açık tutarını aşamaz/);
      const sale2 = await api(A).post('/finance/invoices').send({ ...purchase(), settlementDiscount: 100 }).expect(400);
      expect(sale2.body.message).toMatch(/yalnızca ödeme ve tahsilatta/);
    });

    it('iskontolu tahsilat onaylanınca bakiye ve açık tutar kapanır, iskonto gider olarak yazılır, ekstrede ayrı görünür', async () => {
      const receivableBefore = (await party(customerId)).receivable;
      const col = await create({
        branchId: A.branchId,
        kind: 'COLLECTION',
        partyType: 'CUSTOMER',
        partyId: customerId,
        documentDate: D1,
        paymentMethod: 'BANK_TRANSFER',
        amount: 95_000,
        settlementDiscount: 5_000,
        allocations: [{ invoiceId: saleId, amount: TOTAL }],
      });
      collectionId = col.id;
      expect(col).toMatchObject({ grandTotal: 95_000, settlementDiscount: 5_000, closingTotal: TOTAL, allocated: TOTAL, unallocated: 0 });
      expect(col.effects.join(' ')).toMatch(/iskonto/);
      // Onaylanana kadar hiçbir şey değişmez.
      expect((await party(customerId)).receivable).toBe(receivableBefore);
      expect((await invoice(saleId)).open).toBe(TOTAL);

      const approved = await approve(collectionId);
      expect(approved.applied.map((e: any) => e.key)).toEqual(expect.arrayContaining(['BALANCE', 'EXPENSE']));
      expect((await party(customerId)).receivable).toBe(receivableBefore - TOTAL);
      const sale = await invoice(saleId);
      expect(sale).toMatchObject({ open: 0, paid: TOTAL, dueState: 'PAID' });
      const exp = await db.query(`SELECT e.amount, e.deleted_at, e.supplier_id, c.system_key, c.name FROM expenses e JOIN expense_categories c ON c.id = e.category_id WHERE e.invoice_id = $1`, [collectionId]);
      expect(exp.rows[0]).toMatchObject({ amount: 5_000, deleted_at: null, supplier_id: null, system_key: 'SETTLEMENT_DISCOUNT', name: 'İskonto' });
      expect((await invoice(collectionId)).expense).toMatchObject({ amount: 5_000, categoryName: 'İskonto' });

      const st = (await api(A).get(`/finance/parties/${customerId}/statement`).query({ side: 'RECEIVABLE' }).expect(200)).body;
      const row = st.rows.find((r: any) => r.id === collectionId);
      expect(row).toMatchObject({ credit: TOTAL, settlementDiscount: 5_000, counted: true });
      expect(st.discount).toBeGreaterThanOrEqual(5_000);
      expect(st.closing).toBe((await party(customerId)).receivable);
      const csv = await api(A).get(`/finance/parties/${customerId}/statement/export`).query({ side: 'RECEIVABLE' }).expect(200);
      expect(csv.text).toMatch(/İskonto \(TL\)/);
    });

    it('onay kaldırılınca bakiye, açık tutar ve gider geri alınır; yeniden onayda aynı gider açılır', async () => {
      const receivable = (await party(customerId)).receivable;
      await api(A).post(`/finance/invoices/${collectionId}/unapprove`).send({ reason: 'Banka dekontu yanlış' }).expect(200);
      expect((await party(customerId)).receivable).toBe(receivable + TOTAL);
      expect((await invoice(saleId)).open).toBe(TOTAL);
      const gone = await db.query(`SELECT deleted_at FROM expenses WHERE invoice_id = $1`, [collectionId]);
      expect(gone.rows[0].deleted_at).not.toBeNull();
      await approve(collectionId);
      const back = await db.query(`SELECT count(*)::int AS n, bool_and(deleted_at IS NULL) AS live FROM expenses WHERE invoice_id = $1`, [collectionId]);
      expect(back.rows[0]).toMatchObject({ n: 1, live: true });
      expect((await party(customerId)).receivable).toBe(receivable);
    });

    it('ödemede alınan iskonto borcu kapatır, gelir ya da gider yazılmaz; özet bakiyesi de tutar', async () => {
      const p = await create(purchase({ lines: [line('Sebze', 1, 50_000)] }));
      await approve(p.id);
      const payableBefore = (await party(supplierId)).payable;
      const pay = await create({
        branchId: A.branchId,
        kind: 'PAYMENT',
        partyType: 'SUPPLIER',
        partyId: supplierId,
        documentDate: D1,
        amount: 48_000,
        settlementDiscount: 2_000,
        allocations: [{ invoiceId: p.id, amount: 50_000 }],
      });
      await approve(pay.id);
      expect((await party(supplierId)).payable).toBe(payableBefore - 50_000);
      expect((await invoice(p.id)).open).toBe(0);
      const exp = await db.query(`SELECT count(*)::int AS n FROM expenses WHERE invoice_id = $1`, [pay.id]);
      expect(exp.rows[0].n).toBe(0);
      const summary = (await api(A).get('/finance/invoices/summary').expect(200)).body;
      const parties = (await api(A).get('/finance/parties').query({ businessId: A.businessId }).expect(200)).body.items as any[];
      expect(summary.payable).toBe(parties.reduce((a, x) => a + x.payable, 0));
      expect(summary.receivable).toBe(parties.reduce((a, x) => a + x.receivable, 0));
    });
  });
});
