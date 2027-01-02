/**
 * Muhasebe kapanışı (ikinci tur, kapanış ekibi):
 * - ay sonu maliyet kapanışı stok değerini, zayiyi ve alışı dondurur;
 * - kapanan aya fatura, gider ve stok hareketi yazılamaz; yetkiyle, gerekçeyle geri açılır;
 * - yevmiye her fişte dengelidir, hesap planı eşlemesi uygulanır, aktarım dosyası iner;
 * - demirbaş alış faturasından açılır, zimmetlenir, elden çıkarılır;
 * - başka hesap hiçbir kaydı göremez.
 */
import { INestApplication } from '@nestjs/common';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp } from './helpers';

const TZ = 'Europe/Istanbul';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shift = (period: string, n: number) => {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

describe('muhasebe kapanışı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  const api = (account: SignedUp) => as(app, account.token, account.accountId);
  const current = today().slice(0, 7);
  const prev = shift(current, -1);
  const prevDay = (d: number) => `${prev}-${String(d).padStart(2, '0')}`;
  let supplierId = '';
  let depo = '';
  let kg = '';
  let un = '';
  let draftId = '';
  let assetLineId = '';
  let closeId = '';
  let n = 0;
  const purchase = (over: object = {}) => ({
    branchId: A.branchId,
    kind: 'PURCHASE',
    partyType: 'SUPPLIER',
    partyId: supplierId,
    documentNo: `MK-${++n}`,
    documentDate: prevDay(8),
    lines: [{ productName: 'Peçete', quantity: 1, unit: 'adet', unitPrice: 10_000, vatRate: 20 }],
    ...over,
  });

  beforeAll(async () => {
    app = await createTestApp({ mail: new MemoryMailSender() });
    A = await signup(app, 'Kapanış Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const x of [A, B]) {
      await api(x).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(x).put('/modules/STOCK').send({ enabled: true }).expect(200);
    }
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Ekipman AŞ', isSupplier: true }).expect(201)).body.id;
    const units = (await api(A).get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[];
    kg = units.find((u) => u.abbreviation === 'kg')!.id;
    depo = ((await api(A).get('/stock/warehouses').expect(200)).body.items as { branchId: string; id: string }[]).find((w) => w.branchId === A.branchId)!.id;
    const catId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    un = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catId, name: 'Un', unitId: kg }).expect(201)).body.id;
  });
  afterAll(async () => {
    await app.close();
  });

  it('önizleme: alış, zayi ve dönem sonu stok değeri hesaplanır; içinde bulunulan ay kapatılamaz', async () => {
    await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: prevDay(5), lines: [{ productId: un, quantity: 10, unitId: kg, unitPrice: 2_000 }] }).expect(201);
    const reasonId = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    await api(A).post('/stock/wastes').send({ warehouseId: depo, wasteDate: prevDay(6), lines: [{ productId: un, quantity: 1, unitId: kg, reasonId }] }).expect(201);

    const p = (await api(A).get('/accounting/periods/preview').query({ businessId: A.businessId, period: prev }).expect(200)).body;
    expect(p).toMatchObject({ purchases: 20_000, waste: 2_000, closing: 18_000, cogs: 0, closable: true });
    expect(p.opening + p.purchases - p.cogs - p.waste + p.countDiff + p.adjustment + p.other).toBe(p.closing);
    expect(p.snapshot.topProducts[0]).toMatchObject({ name: 'Un', value: 18_000 });

    await api(A).post('/accounting/periods/close').send({ businessId: A.businessId, period: current }).expect(400);
  });

  it('onay bekleyen belge varken kapanış uyarır; bilerek kapatılınca dönem kilitlenir', async () => {
    const asset = (await api(A).post('/finance/invoices').send(purchase({ lines: [{ productName: 'Kahve makinesi', quantity: 1, unit: 'adet', unitPrice: 50_000, vatRate: 20 }] })).expect(201)).body;
    await api(A).post(`/finance/invoices/${asset.id}/approve`).expect(200);
    assetLineId = (await api(A).get(`/finance/invoices/${asset.id}`).expect(200)).body.lines[0].id;
    draftId = (await api(A).post('/finance/invoices').send(purchase()).expect(201)).body.id;
    // Silinen taslak kapanışı bekletmez.
    const silinen = (await api(A).post('/finance/invoices').send(purchase()).expect(201)).body.id;
    await api(A).delete(`/finance/invoices/${silinen}`);
    await api(A).get(`/finance/invoices/${silinen}`).expect(404);

    const refused = await api(A).post('/accounting/periods/close').send({ businessId: A.businessId, period: prev }).expect(409);
    expect(refused.body.message).toContain('onay bekleyen 1 belge');
    const closed = (await api(A).post('/accounting/periods/close').send({ businessId: A.businessId, period: prev, acceptPending: true, note: 'Ay sonu' }).expect(201)).body;
    closeId = closed.id;
    expect(closed).toMatchObject({ status: 'CLOSED', closing: 18_000, waste: 2_000, purchases: 20_000 });
    expect(closed.snapshot.journal.trial.some((t: { code: string }) => t.code === '689')).toBe(true);
    await api(A).post('/accounting/periods/close').send({ businessId: A.businessId, period: prev, acceptPending: true }).expect(409);

    // Kilit: fatura girişi, onay, stok hareketi ve gider o aya yazılamaz.
    const lockedInvoice = await api(A).post('/finance/invoices').send(purchase()).expect(409);
    expect(lockedInvoice.body.message).toContain('kilitli');
    await api(A).post(`/finance/invoices/${draftId}/approve`).expect(409);
    await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: prevDay(12), lines: [{ productId: un, quantity: 1, unitId: kg, unitPrice: 2_000 }] }).expect(409);
    const categoryId = (await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    await api(A).post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: prevDay(12), amount: 1_000, paymentMethod: 'CASH' }).expect(409);
    // Açık dönem etkilenmez.
    await api(A).post('/finance/expenses').send({ branchId: A.branchId, categoryId, businessDate: today(), amount: 1_000, paymentMethod: 'CASH' }).expect(201);

    const list = (await api(A).get('/accounting/periods').query({ businessId: A.businessId }).expect(200)).body;
    expect(list.months.find((m: { period: string }) => m.period === prev)).toMatchObject({ status: 'CLOSED', closingValue: 18_000 });
    expect(list.months.find((m: { period: string }) => m.period === current).status).toBe('RUNNING');
    const trail = (await api(A).get('/audit-trail?action=accounting.period_closed').expect(200)).body.items;
    expect(trail.length).toBe(1);

    const x = await api(A).get(`/accounting/periods/${closeId}/export`).expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
  });

  it('başka hesap kapanışı göremez, kapatamaz, geri açamaz', async () => {
    await api(B).get(`/accounting/periods/${closeId}`).expect(404);
    await api(B).post(`/accounting/periods/${closeId}/reopen`).send({ reason: 'Yanlışlıkla kapatıldı, düzeltme' }).expect(404);
    await api(B).get('/accounting/periods').query({ businessId: A.businessId }).expect(404);
    await api(B).post('/accounting/periods/close').send({ businessId: A.businessId, period: prev }).expect(404);
  });

  it('geri açma gerekçe ister, denetim kaydına düşer ve kilidi kaldırır', async () => {
    await api(A).post(`/accounting/periods/${closeId}/reopen`).send({ reason: 'kısa' }).expect(400);
    const r = (await api(A).post(`/accounting/periods/${closeId}/reopen`).send({ reason: 'Tedarikçi faturası geç geldi, eklenecek' }).expect(201)).body;
    expect(r).toMatchObject({ status: 'REOPENED', reopenReason: 'Tedarikçi faturası geç geldi, eklenecek' });
    await api(A).post(`/accounting/periods/${closeId}/reopen`).send({ reason: 'Tedarikçi faturası geç geldi, eklenecek' }).expect(409);
    await api(A).post(`/finance/invoices/${draftId}/approve`).expect(200);
    expect((await api(A).get('/audit-trail?action=accounting.period_reopened').expect(200)).body.items.length).toBe(1);
    // Yeniden kapatılabilir; geçmişte iki satır olur.
    await api(A).post('/accounting/periods/close').send({ businessId: A.businessId, period: prev }).expect(201);
    const list = (await api(A).get('/accounting/periods').query({ businessId: A.businessId }).expect(200)).body;
    expect(list.history.filter((h: { period: string }) => h.period === prev).map((h: { status: string }) => h.status).sort()).toEqual(['CLOSED', 'REOPENED']);
  });

  it('yevmiye: her fiş dengeli, eşleme uygulanır, aktarım düzenleri iner', async () => {
    const tagId = (await api(A).post('/finance/tags').send({ businessId: A.businessId, name: 'Ambalaj', direction: 'EXPENSE', color: 'amber' }).expect(201)).body.id;
    await api(A)
      .put('/accounting/maps')
      .send({ businessId: A.businessId, items: [{ sourceType: 'SYSTEM', sourceKey: 'PAYABLE', accountCode: '320.01', accountName: 'Satıcılar' }, { sourceType: 'TAG', sourceKey: tagId, accountCode: '760.05' }, { sourceType: 'VAT_IN', sourceKey: '20', accountCode: '191.20' }] })
      .expect(200);
    await api(A).put('/accounting/maps').send({ businessId: A.businessId, items: [{ sourceType: 'TAG', sourceKey: '00000000-0000-4000-8000-000000000000', accountCode: '1' }] }).expect(400);
    await api(A).put('/accounting/maps').send({ businessId: A.businessId, items: [{ sourceType: 'SYSTEM', sourceKey: 'COGS', accountCode: '62;1' }] }).expect(400);
    await api(B).put('/accounting/maps').send({ businessId: A.businessId, items: [] }).expect(404);
    const maps = (await api(A).get('/accounting/maps').query({ businessId: A.businessId }).expect(200)).body;
    expect(maps.items.find((i: { sourceType: string; sourceKey: string }) => i.sourceType === 'TAG' && i.sourceKey === tagId).accountCode).toBe('760.05');

    const j = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: `${prev}-01`, to: today() }).expect(200)).body;
    expect(j.entryCount).toBeGreaterThanOrEqual(4);
    for (const e of j.entries) {
      const d = e.lines.reduce((s: number, l: { debit: number }) => s + l.debit, 0);
      const c = e.lines.reduce((s: number, l: { credit: number }) => s + l.credit, 0);
      expect(d).toBe(c);
    }
    expect(j.totals.debit).toBe(j.totals.credit);
    const buy = j.entries.find((e: { source: string; lines: { text: string }[] }) => e.source === 'PURCHASE' && e.lines.some((l) => l.text === 'Kahve makinesi'));
    expect(buy.lines.map((l: { account: { code: string } }) => l.account.code)).toEqual(expect.arrayContaining(['770', '191.20', '320.01']));
    expect(j.entries.some((e: { source: string }) => e.source === 'COST_CLOSE')).toBe(true);

    const csv = await api(A).get('/accounting/journal/export').query({ businessId: A.businessId, from: `${prev}-01`, to: today(), layout: 'LUCA', format: 'csv' }).expect(200);
    expect(csv.text).toContain('Fiş Tarihi');
    expect(csv.text).toContain('320.01');
    const xlsx = await api(A).get('/accounting/journal/export').query({ businessId: A.businessId, from: `${prev}-01`, to: today(), layout: 'LOGO', format: 'xlsx' }).expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: '2020-01-01', to: today() }).expect(400);
  });

  it('demirbaş: faturadan açılır, ikinci kez açılamaz, zimmet devredilir, elden çıkarılır', async () => {
    const lines = (await api(A).get('/accounting/fixed-assets/invoice-lines').query({ businessId: A.businessId }).expect(200)).body.items;
    expect(lines.map((l: { id: string }) => l.id)).toContain(assetLineId);
    const a = (await api(A).post('/accounting/fixed-assets/from-invoice').send({ invoiceLineId: assetLineId, category: 'KITCHEN', assignee: { name: 'Bar sorumlusu' } }).expect(201)).body;
    expect(a).toMatchObject({ code: 'DMR-0001', name: 'Kahve makinesi', cost: 50_000, usefulLifeYears: 5, holder: { name: 'Bar sorumlusu' } });
    await api(A).post('/accounting/fixed-assets/from-invoice').send({ invoiceLineId: assetLineId }).expect(409);
    await api(B).post('/accounting/fixed-assets/from-invoice').send({ invoiceLineId: assetLineId }).expect(404);

    const manual = (await api(A).post('/accounting/fixed-assets').send({ branchId: A.branchId, name: 'Buzdolabı', category: 'KITCHEN', acquisitionDate: today(), cost: 120_000, usefulLifeYears: 5, method: 'DECLINING_BALANCE' }).expect(201)).body;
    expect(manual.code).toBe('DMR-0002');
    await api(A).post('/accounting/fixed-assets').send({ branchId: A.branchId, name: 'Hatalı', category: 'KITCHEN', acquisitionDate: today(), cost: 1_000, salvageValue: 1_000, usefulLifeYears: 5 }).expect(400);

    const moved = (await api(A).post(`/accounting/fixed-assets/${a.id}/assign`).send({ name: 'Mutfak şefi' }).expect(201)).body;
    expect(moved.holder.name).toBe('Mutfak şefi');
    const detail = (await api(A).get(`/accounting/fixed-assets/${a.id}`).expect(200)).body;
    expect(detail.assignments).toHaveLength(2);
    expect(detail.assignments.filter((x: { returnedAt: string | null }) => !x.returnedAt)).toHaveLength(1);
    expect(detail.schedule).toHaveLength(5);
    expect(detail.invoice.documentNo).toMatch(/^MK-/);

    await api(A).post(`/accounting/fixed-assets/${a.id}/dispose`).send({ note: 'ok' }).expect(400);
    const gone = (await api(A).post(`/accounting/fixed-assets/${a.id}/dispose`).send({ note: 'İkinci el satıldı', amount: 30_000 }).expect(201)).body;
    expect(gone).toMatchObject({ status: 'DISPOSED', holder: null, disposalAmount: 30_000 });
    await api(A).post(`/accounting/fixed-assets/${a.id}/assign`).send({ name: 'Kimse' }).expect(409);

    const list = (await api(A).get('/accounting/fixed-assets').query({ businessId: A.businessId }).expect(200)).body;
    expect(list.summary).toMatchObject({ count: 1, cost: 120_000 });
    expect((await api(B).get('/accounting/fixed-assets').expect(200)).body.items).toEqual([]);
    const x = await api(A).get('/accounting/fixed-assets/export').query({ businessId: A.businessId, format: 'xlsx' }).expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
  });
});
