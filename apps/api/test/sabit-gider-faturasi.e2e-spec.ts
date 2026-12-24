/**
 * Sabit maliyetin günü gelen kalemine tek taslak fatura açılır; iş kaç kez
 * çalışırsa çalışsın çoğalmaz ve gider iki kez yazılmaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { RecurringCostsService } from '../src/finance/recurring.service';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

const day = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * 86_400_000));

describe('sabit giderden taslak fatura', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let recurring: RecurringCostsService;
  let supplier: string;
  let category: string;
  const { api, invite } = posKit(() => app, () => A);
  const cost = async (extra: object = {}) =>
    (await api(A).post('/finance/recurring-costs').send({ branchId: A.branchId, categoryId: category, name: 'Temizlik', supplierId: supplier, amount: 12_000, schedule: 'DAILY', startDate: day(-2), endDate: day(), ...extra }).expect(201)).body;
  const occ = async (costId: string) => (await api(A).get(`/finance/recurring-costs/${costId}`).expect(200)).body.occurrences.sort((a: any, b: any) => a.dueDate.localeCompare(b.dueDate));
  const invoices = async () => (await db.query(`SELECT id, status, document_no FROM ledger_invoices WHERE account_id = $1 AND deleted_at IS NULL`, [A.accountId])).rows;
  const expenses = async () => (await db.query(`SELECT amount, source FROM expenses WHERE account_id = $1 AND deleted_at IS NULL`, [A.accountId])).rows;

  beforeAll(async () => {
    app = await createTestApp();
    recurring = app.get(RecurringCostsService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sabit Fatura');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Temizlikçi', isSupplier: true }).expect(201)).body.id;
    category = (await api(A).post('/finance/categories').send({ businessId: A.businessId, name: 'Temizlik gideri' }).expect(201)).body.id;
  });
  afterAll(async () => {
    // Gece işi bütün hesapları gezer: ortak veritabanında etkin tanım bırakılmaz.
    await db?.query(`UPDATE recurring_costs SET archived_at = now() WHERE account_id = ANY($1::uuid[]) AND archived_at IS NULL`, [A ? [A.accountId] : []]);
    await db?.end();
    await app?.close();
  });

  it('günü gelene tek taslak açılır; aynı anda ve art arda çalışan iş çoğaltmaz; onay gideri bir kez yazar', async () => {
    await api(A).post('/finance/recurring-costs').send({ branchId: A.branchId, categoryId: category, name: 'Kartsız', amount: 100, schedule: 'DAILY', autoInvoice: true }).expect(400).expect((r) => expect(r.body.code).toBe('RECURRING_SUPPLIER_REQUIRED'));
    // Kapalıyken bugünkü davranış: fatura açılmaz.
    const plain = await cost({ name: 'Eski' });
    expect(plain).toMatchObject({ autoInvoice: false, invoiceVatRate: null });
    await recurring.generateAll();
    expect(await invoices()).toHaveLength(0);

    const c = await cost({ autoInvoice: true, invoiceVatRate: 20 });
    expect(c).toMatchObject({ autoInvoice: true, autoInvoiceProblem: null });
    await Promise.all([recurring.generateAll(), recurring.generateAll(), recurring.generateAll()]);
    await recurring.generateAll();
    const list = await occ(c.id);
    expect(list.map((o: any) => o.invoice?.status)).toEqual(['DRAFT', 'DRAFT', 'DRAFT']);
    expect(await invoices()).toHaveLength(3);
    expect(await expenses()).toHaveLength(0);
    const inv = (await api(A).get(`/finance/invoices/${list[0].invoice.id}`).expect(200)).body;
    expect(inv).toMatchObject({ kind: 'PURCHASE', documentDate: day(-2), dueDate: day(-2), grandTotal: 12_000, vatTotal: 2_000, expenseCategoryId: category, partyId: supplier });
    // Tanımı kaydetmek bugünkü kalemi silip ikinci taslağı açmaz.
    await api(A).patch(`/finance/recurring-costs/${c.id}`).send({ note: 'Yeni not' }).expect(200);
    expect(await invoices()).toHaveLength(3);

    // Taslak dururken ödendi işareti ikinci gideri yazamaz.
    await api(A).post(`/finance/recurring-costs/occurrences/${list[0].id}/pay`).send({}).expect(409).expect((r) => expect(r.body).toMatchObject({ code: 'OCCURRENCE_INVOICED', invoiceId: inv.id }));
    await api(A).post(`/finance/recurring-costs/occurrences/${list[0].id}/skip`).send({}).expect(409);
    await api(A).post(`/finance/invoices/${inv.id}/approve`).expect(200);
    expect(await expenses()).toEqual([{ amount: 12_000, source: 'INVOICE' }]);
    expect((await occ(c.id))[0]).toMatchObject({ status: 'PAID', statusLabel: 'Faturalandı', expense: { amount: 12_000 }, invoice: { id: inv.id, status: 'APPROVED' } });
    await api(A).post(`/finance/recurring-costs/occurrences/${list[0].id}/pay`).send({}).expect(409);
    await api(A).post(`/finance/recurring-costs/occurrences/${list[0].id}/reset`).send({}).expect(409);
    expect(await expenses()).toHaveLength(1);

    // Onay kalkınca kalem yeniden bekler, yeniden onayda yine tek gider olur.
    await api(A).post(`/finance/invoices/${inv.id}/unapprove`).send({ reason: 'Tutar yanlış' }).expect(200);
    expect(await expenses()).toHaveLength(0);
    expect((await occ(c.id))[0]).toMatchObject({ status: 'PENDING', expenseId: null });
    await api(A).post(`/finance/invoices/${inv.id}/approve`).expect(200);
    expect(await expenses()).toHaveLength(1);

    // Silinen taslağı iş yeniden açmaz; kalem elle ödenebilir ya da faturası elle açılabilir.
    await api(A).delete(`/finance/invoices/${list[1].invoice.id}`).expect((r) => expect([200, 204]).toContain(r.status));
    await api(A).delete(`/finance/invoices/${list[2].invoice.id}`).expect((r) => expect([200, 204]).toContain(r.status));
    await recurring.generateAll();
    expect(await invoices()).toHaveLength(1);
    await api(A).post(`/finance/recurring-costs/occurrences/${list[1].id}/pay`).send({}).expect(200);
    await api(A).post(`/finance/recurring-costs/occurrences/${list[1].id}/invoice`).expect(409);
    const manual = await Promise.all([1, 2].map(() => api(A).post(`/finance/recurring-costs/occurrences/${list[2].id}/invoice`).expect(200)));
    expect(manual[0].body.invoice.id).toBe(manual[1].body.invoice.id);
    expect(await invoices()).toHaveLength(2);
    expect(await expenses()).toHaveLength(2);
  });

  it('sonradan açılınca geçmişe fatura açılmaz; arşivlenen tedarikçide neden görünür', async () => {
    const before = (await invoices()).length;
    const c = await cost({ name: 'Sonradan', endDate: null });
    await api(A).patch(`/finance/recurring-costs/${c.id}`).send({ autoInvoice: true }).expect(200);
    expect((await occ(c.id)).filter((o: any) => o.invoice).map((o: any) => o.dueDate)).toEqual([day()]);
    expect(await invoices()).toHaveLength(before + 1);
    await api(A).post(`/finance/parties/${supplier}/archive`).expect((r) => expect([200, 201]).toContain(r.status));
    expect((await api(A).get(`/finance/recurring-costs/${c.id}`).expect(200)).body.cost.autoInvoiceProblem).toBe('NO_SUPPLIER');
    await api(A).post(`/finance/parties/${supplier}/restore`).expect((r) => expect([200, 201]).toContain(r.status));
  });

  it('yetki: başka şube, fatura izni olmayan ve başka işletme açamaz', async () => {
    const c = await cost({ name: 'Yetki' });
    const [o] = await occ(c.id);
    const other = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    const role = (name: string, permissions: string[]) => api(A).post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    await role('Faturacı', ['FINANCE_MANAGE', 'INVOICE_CREATE']);
    await role('Giderci', ['FINANCE_MANAGE']);
    const far = await invite('Faturacı', [{ branchId: other }], 'Uzak');
    const noInvoice = await invite('Giderci', [{ branchId: A.branchId }], 'Giderci');
    const B = await signup(app, 'Sabit Yabancı');
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const url = `/finance/recurring-costs/occurrences/${o.id}/invoice`;
    expect([403, 404]).toContain((await api(far).post(url)).status);
    expect([403, 404]).toContain((await api(noInvoice).post(url)).status);
    await api(B, B).post(url).expect(404);
    expect((await occ(c.id))[0].invoice).toBeNull();
  });
});
