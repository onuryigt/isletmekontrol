/**
 * Üstünlük turu (u-muhasebe): muhasebe denetimleri.
 *
 * A6 ileri tarihli KDV oranı ve etki önizlemesi, A8 son alış fiyatından
 * sapma onayı, A14 stok kartına göre tedarikçi karşılaştırması, A15 maliyet
 * sıçraması, B2 adisyon bazında satış yevmiyesi, A1 e-Adisyon XML arşivi,
 * B4 eşleşme önerisinin toplu kabulü ve kullanılmayan eşleşme, B5 KDV
 * beyanname kilidi, B13 vade hatırlatması, B15 itirazın tedarikçiye
 * e-postası ve cevap bağlantısı, B16 yevmiyede iskonto satırı.
 *
 * Posta bellekteki sahte sürücüyle çalışır; dış servis çağrılmaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { FinanceControlsService } from '../src/finance/controls/controls.service';
import { MemoryMailSender } from '../src/mail/mail';
import { TaxChangeScheduler } from '../src/pos/edocument/tax-change';
import { vknCheckDigit } from '../src/finance/ledger';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

jest.setTimeout(180_000);

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * DAY));
const TODAY = istDay(0);
const prevMonth = (() => {
  const [y, m] = TODAY.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
})();
const inPrev = (d: number) => `${prevMonth}-${String(d).padStart(2, '0')}`;

describe('u-muhasebe: muhasebe denetimleri', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  const mail = new MemoryMailSender();
  const api = (x: SignedUp) => as(app, x.token, x.accountId);
  const pub = () => request(app.getHttpServer());
  let supplierId: string;
  let supplier2Id: string;
  let supplierTax: string;
  let n = 0;
  const purchase = (over: object = {}) => ({
    branchId: A.branchId,
    kind: 'PURCHASE',
    partyType: 'SUPPLIER',
    partyId: supplierId,
    documentNo: `UM-${++n}`,
    documentDate: TODAY,
    lines: [{ productName: 'Peçete', quantity: 1, unit: 'adet', unitPrice: 10_000, vatRate: 20 }],
    ...over,
  });
  const create = async (body: object) => (await api(A).post('/finance/invoices').send(body).expect(201)).body;

  beforeAll(async () => {
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Muhasebe Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const x of [A, B]) {
      await api(x).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(x).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(x).put('/modules/POS').send({ enabled: true }).expect(200);
    }
    const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
    supplierTax = `${first}${vknCheckDigit(first)}`;
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Hal Sebze', isSupplier: true, taxId: supplierTax, email: 'muhasebe@hal.example' }).expect(201)).body.id;
    supplier2Id = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Pazar Sebze', isSupplier: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('A6: ileri tarihli KDV oranı bekler, önizleme etkiyi söyler, günü gelince ürünlere uygulanır', async () => {
    const panel = api(A);
    const group = (await panel.put(`/pos/fiscal/${A.branchId}/group`).send({ name: 'Yiyecek', rateBp: 1000 }).expect(200)).body.id as string;
    const cat = (await panel.post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Tatlı' }).expect(201)).body.id;
    const item = (await panel.post('/pos/menu/items').send({ businessId: A.businessId, name: 'Sütlaç', price: 12_000, menuCategoryId: cat, fiscalTaxGroupId: group }).expect(201)).body;
    expect(item.taxRateBp).toBe(1000);

    const p = (await panel.post(`/pos/fiscal/${A.branchId}/group/${group}/preview`).send({ rateBp: 2000 }).expect(201)).body;
    expect(p).toMatchObject({ products: 1, sampleProducts: ['Sütlaç'], openTickets: 0, currentRateBp: 1000, rateBp: 2000 });
    await api(B).post(`/pos/fiscal/${B.branchId}/group/${group}/preview`).send({ rateBp: 2000 }).expect(404);

    await panel.put(`/pos/fiscal/${A.branchId}/group`).send({ id: group, name: 'Yiyecek', rateBp: 2000, effectiveFrom: istDay(-1) }).expect(400);
    const tomorrow = istDay(1);
    const pending = (await panel.put(`/pos/fiscal/${A.branchId}/group`).send({ id: group, name: 'Yiyecek', rateBp: 2000, effectiveFrom: tomorrow }).expect(200)).body;
    expect(pending).toMatchObject({ rateBp: 1000, pendingRateBp: 2000 });
    expect(String(pending.pendingFrom).slice(0, 10)).toBe(tomorrow);
    // Bugün henüz uygulanmaz.
    await app.get(TaxChangeScheduler).tick(new Date());
    let row = await db.query('SELECT rate_bp, pending_rate_bp FROM pos_tax_groups WHERE id = $1', [group]);
    expect(row.rows[0]).toMatchObject({ rate_bp: 1000, pending_rate_bp: 2000 });
    // Günü gelince oran ve ürün değişir, bekleyen temizlenir.
    await app.get(TaxChangeScheduler).tick(new Date(Date.now() + 2 * DAY));
    row = await db.query('SELECT rate_bp, pending_rate_bp, history FROM pos_tax_groups WHERE id = $1', [group]);
    expect(row.rows[0]).toMatchObject({ rate_bp: 2000, pending_rate_bp: null });
    expect(row.rows[0].history.some((h: { effectiveFrom?: string }) => h.effectiveFrom === tomorrow)).toBe(true);
    const mi = await db.query('SELECT tax_rate_bp FROM pos_menu_items WHERE id = $1', [item.id]);
    expect(mi.rows[0].tax_rate_bp).toBe(2000);

    // Bekleyen değişiklik geri alınabilir.
    await panel.put(`/pos/fiscal/${A.branchId}/group`).send({ id: group, name: 'Yiyecek', rateBp: 1000, effectiveFrom: istDay(3) }).expect(200);
    const cancelled = (await panel.delete(`/pos/fiscal/${A.branchId}/group/${group}/pending`).expect(200)).body;
    expect(cancelled).toMatchObject({ rateBp: 2000, pendingRateBp: null });
    await panel.delete(`/pos/fiscal/${A.branchId}/group/${group}/pending`).expect(409);
  });

  it('A8: son alıştan eşiği aşan fiyat onaylanırken "gördüm" ister; eşik işletme ayarıdır', async () => {
    const first = await create(purchase({ lines: [{ productName: 'Domates', quantity: 10, unit: 'kg', unitPrice: 2_000, vatRate: 1 }] }));
    await api(A).post(`/finance/invoices/${first.id}/approve`).expect(200);
    const second = await create(purchase({ lines: [{ productName: 'domates', quantity: 10, unit: 'kg', unitPrice: 2_600, vatRate: 1 }] }));
    const dev = (await api(A).get(`/finance/invoices/${second.id}/price-deviations`).expect(200)).body;
    expect(dev.threshold).toBe(10);
    expect(dev.items).toHaveLength(1);
    expect(dev.items[0]).toMatchObject({ productName: 'domates', previousUnitNet: 2_000, unitNet: 2_600, changePct: 30, basis: 'NAME' });
    const refused = await api(A).post(`/finance/invoices/${second.id}/approve`).send({}).expect(409);
    expect(refused.body).toMatchObject({ code: 'PRICE_DEVIATION' });
    expect(refused.body.deviations).toHaveLength(1);
    await api(B).get(`/finance/invoices/${second.id}/price-deviations`).expect(404);
    await api(A).post(`/finance/invoices/${second.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    const log = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'ledger.invoice_price_deviation_acknowledged'`, [A.accountId]);
    expect(log.rows[0].n).toBe(1);

    // Eşik %50 olunca %30 artış onayı durdurmaz.
    await api(A).put('/finance/control-settings').send({ businessId: A.businessId, priceDeviationPct: 50 }).expect(200);
    await api(B).put('/finance/control-settings').send({ businessId: A.businessId, priceDeviationPct: 5 }).expect(404);
    const third = await create(purchase({ lines: [{ productName: 'Domates', quantity: 10, unit: 'kg', unitPrice: 3_300, vatRate: 1 }] }));
    await api(A).post(`/finance/invoices/${third.id}/approve`).expect(200);
    await api(A).put('/finance/control-settings').send({ businessId: A.businessId, priceDeviationPct: 0 }).expect(400);
    const s = (await api(A).get('/finance/control-settings').query({ businessId: A.businessId }).expect(200)).body;
    expect(s).toMatchObject({ priceDeviationPct: 50, costJumpPct: 10, vatCadence: 'MONTHLY', dueReminderDays: 0, canManage: true });
  });

  it('A14: stok kartına bağlı kalemler tedarikçiler arası karşılaştırılır, en ucuza göre fark verilir', async () => {
    const kg = ((await api(A).get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[]).find((u) => u.abbreviation === 'kg')!.id;
    const catId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Sebze' }).expect(201)).body.id;
    const biber = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catId, name: 'Biber', unitId: kg }).expect(201)).body.id;
    const a1 = await create(purchase({ lines: [{ productName: 'SİVRİ BİBER', quantity: 1, unit: 'kg', unitPrice: 4_000, vatRate: 1, stockProductId: biber, stockUnitId: kg }] }));
    const a2 = await create(purchase({ partyId: supplier2Id, lines: [{ productName: 'Biber sivri', quantity: 1, unit: 'kg', unitPrice: 5_000, vatRate: 1, stockProductId: biber, stockUnitId: kg }] }));
    for (const i of [a1, a2]) await api(A).post(`/finance/invoices/${i.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    const byName = (await api(A).get('/finance/invoice-lines/price-history').query({ productName: 'SİVRİ BİBER' }).expect(200)).body;
    expect(byName.suppliers).toHaveLength(1);
    expect(byName.stockProducts).toEqual([{ id: biber, name: 'Biber', count: 1 }]);
    const byStock = (await api(A).get('/finance/invoice-lines/price-history').query({ stockProductId: biber }).expect(200)).body;
    expect(byStock).toMatchObject({ productName: 'Biber', stockProductId: biber, cheapest: 'Hal Sebze' });
    expect(byStock.suppliers.map((s: { partyName: string; aboveCheapestPct: number | null; names: string[] }) => [s.partyName, s.aboveCheapestPct, s.names])).toEqual([
      ['Hal Sebze', 0, ['SİVRİ BİBER']],
      ['Pazar Sebze', 25, ['Biber sivri']],
    ]);
    await api(B).get('/finance/invoice-lines/price-history').query({ stockProductId: biber }).expect(404);
  });

  it('B4: eşlenmemiş satırların önerisi toplu kabul edilir; hiç kullanılmayan eşleşme arşive önerilir', async () => {
    const kg = ((await api(A).get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[]).find((u) => u.abbreviation === 'kg')!.id;
    const catId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Meyve' }).expect(201)).body.id;
    await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catId, name: 'Limon', unitId: kg }).expect(201);
    await create(purchase({ lines: [{ productName: 'Limon', quantity: 3, unit: 'kg', unitPrice: 1_000, vatRate: 1 }] }));
    const un = (await api(A).get('/finance/line-matches/unmatched').query({ businessId: A.businessId }).expect(200)).body.items as { name: string; supplierTaxId: string | null; suggestion: { productName: string } | null }[];
    const limon = un.find((u) => u.name === 'Limon')!;
    expect(limon.suggestion?.productName).toBe('Limon');
    const accepted = (await api(A).post('/finance/line-matches/accept-suggestions').send({ businessId: A.businessId, items: [{ name: 'Limon', supplierTaxId: limon.supplierTaxId }, { name: 'Hiç olmayan ürün', supplierTaxId: limon.supplierTaxId }] }).expect(200)).body;
    expect(accepted.created).toBe(1);
    expect(accepted.skipped).toEqual([{ name: 'Hiç olmayan ürün', reason: 'Öneri yok.' }]);
    const again = (await api(A).post('/finance/line-matches/accept-suggestions').send({ businessId: A.businessId, items: [{ name: 'Limon', supplierTaxId: limon.supplierTaxId }] }).expect(200)).body;
    expect(again.created).toBe(0);
    const after = (await api(A).get('/finance/line-matches/unmatched').query({ businessId: A.businessId }).expect(200)).body.items as { name: string }[];
    expect(after.some((u) => u.name === 'Limon')).toBe(false);
    await api(B).post('/finance/line-matches/accept-suggestions').send({ businessId: A.businessId, items: [{ name: 'Limon' }] }).expect(404);

    // 90 günden eski, hiç kullanılmamış eşleşme işaretlenir ve toplu arşive alınır.
    await db.query(`UPDATE invoice_line_matches SET created_at = now() - interval '120 days' WHERE account_id = $1 AND line_text = 'Limon'`, [A.accountId]);
    const list = (await api(A).get('/finance/line-matches').query({ businessId: A.businessId, unused: true }).expect(200)).body;
    expect(list.unused).toBe(1);
    expect(list.items.map((i: { lineText: string; unused: boolean }) => [i.lineText, i.unused])).toEqual([['Limon', true]]);
    const ids = list.items.map((i: { id: string }) => i.id);
    await api(B).post('/finance/line-matches/archive-unused').send({ businessId: B.businessId, ids }).expect(200).expect((r) => expect(r.body.archived).toBe(0));
    expect((await api(A).post('/finance/line-matches/archive-unused').send({ businessId: A.businessId, ids }).expect(200)).body).toEqual({ archived: 1, skipped: 0 });
  });

  it('B16: ödeme ve tahsilattaki iskonto yevmiyede ayrı hesapta görünür, fiş dengeli kalır', async () => {
    const pay = await create({ branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: TODAY, paymentMethod: 'BANK_TRANSFER', amount: 9_000, settlementDiscount: 1_000 });
    await api(A).post(`/finance/invoices/${pay.id}/approve`).expect(200);
    const j = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: TODAY, to: TODAY }).expect(200)).body;
    const e = j.entries.find((x: { source: string; documentNo: string }) => x.source === 'PAYMENT' && x.documentNo === pay.documentNo);
    const lines = e.lines.map((l: { account: { code: string }; debit: number; credit: number }) => [l.account.code, l.debit, l.credit]);
    expect(lines).toEqual(expect.arrayContaining([['320', 10_000, 0], ['649', 0, 1_000]]));
    expect(e.lines.reduce((s: number, l: { debit: number; credit: number }) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it('B2 ve A1: adisyon bazında satış fişi; seçili adisyonlar e-Adisyon XML arşivi olarak iner', async () => {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa U', kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    const soldAt = new Date(`${TODAY}T09:00:00+03:00`).toISOString();
    await pub()
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({
        sales: [
          { externalId: 'u-1', receiptNo: 'AD-1', soldAt, total: 130, table: 'Masa 4', items: [{ name: 'Çay & Simit', quantity: 2, unitPrice: 50, total: 100, taxRate: 10 }, { name: 'Su', quantity: 1, unitPrice: 30, total: 30, taxRate: 20 }], payments: [{ method: 'CASH', amount: 100 }, { method: 'CARD', amount: 30 }] },
          { externalId: 'u-2', receiptNo: 'AD-2', soldAt, total: 40, status: 'CANCELLED', items: [{ name: 'Su', quantity: 1, unitPrice: 40, total: 40, taxRate: 20 }], payments: [{ method: 'CASH', amount: 40 }] },
        ],
      })
      .expect(200);
    const j = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: TODAY, to: TODAY, salesBasis: 'TICKET' }).expect(200)).body;
    expect(j.counts.TICKET).toBe(1);
    const t = j.entries.find((x: { source: string }) => x.source === 'TICKET');
    expect(t).toMatchObject({ documentNo: 'AD-1', sourceLabel: 'Adisyon' });
    expect(t.lines.reduce((s: number, l: { debit: number; credit: number }) => s + l.debit - l.credit, 0)).toBe(0);
    expect(t.lines.filter((l: { debit: number }) => l.debit > 0).reduce((s: number, l: { debit: number }) => s + l.debit, 0)).toBe(13_000);
    const plain = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: TODAY, to: TODAY }).expect(200)).body;
    expect(plain.counts.TICKET).toBeUndefined();
    const sap = await api(A).get('/accounting/journal/export').query({ businessId: A.businessId, from: TODAY, to: TODAY, layout: 'SAP', format: 'csv', salesBasis: 'TICKET' }).expect(200);
    expect(sap.headers['content-disposition']).toContain('-adisyon-');
    expect(sap.text).toContain('AD-1');

    const ids = (await db.query(`SELECT id, external_id FROM sales WHERE account_id = $1 AND external_id IN ('u-1','u-2') ORDER BY external_id`, [A.accountId])).rows.map((r) => r.id as string);
    const zip = await api(A).post('/sales/receipts/e-adisyon').send({ ids }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    expect(zip.headers['x-skipped']).toBe('1');
    const body = (zip.body as Buffer).toString('latin1');
    expect(body).toContain('BENIOKU.txt');
    expect(body).toContain('AD-1.xml');
    expect(body).toContain('<cbc:ProfileID>EADISYON</cbc:ProfileID>');
    expect(body).toContain('&amp; Simit');
    expect(body).not.toContain('AD-2.xml');
    await api(B).post('/sales/receipts/e-adisyon').send({ ids }).expect((r) => expect([403, 404]).toContain(r.status));
    await api(A).post('/sales/receipts/e-adisyon').send({ ids: [] }).expect(400);
  });

  it('B13: vadesi gelen ödeme sözü ve taksit bir kez bildirilir; kaç gün önce işletme ayarıdır', async () => {
    const svc = app.get(FinanceControlsService);
    const promise = (await api(A).post(`/finance/parties/${supplierId}/payment-promises`).send({ side: 'PAYABLE', promiseDate: TODAY, amount: 5_000 }).expect(201)).body;
    expect(promise.id).toBeTruthy();
    const first = await svc.runDueReminders();
    expect(first.filter((r) => r.accountId === A.accountId && r.kind === 'PROMISE')).toHaveLength(1);
    expect(await svc.runDueReminders().then((r) => r.filter((x) => x.accountId === A.accountId))).toHaveLength(0);
    const notes = ((await api(A).get('/notifications?limit=100').expect(200)).body.items as { kind: string; title: string; body: string }[]).filter((x) => x.kind === 'FINANCE_DUE_REMINDER');
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain('Hal Sebze');
    expect(notes[0].body).toContain('bugün');

    await api(A).put('/finance/control-settings').send({ businessId: A.businessId, dueReminderDays: 2 }).expect(200);
    await api(A).post(`/finance/parties/${supplierId}/payment-plans`).send({ side: 'PAYABLE', title: 'Hal borcu', totalAmount: 6_000, installments: [{ dueDate: istDay(2), amount: 6_000 }] }).expect(201);
    const second = await svc.runDueReminders();
    expect(second.filter((r) => r.accountId === A.accountId).map((r) => r.kind)).toEqual(['INSTALLMENT']);
    expect(((await api(B).get('/notifications?limit=100').expect(200)).body.items as { kind: string }[]).filter((x) => x.kind === 'FINANCE_DUE_REMINDER')).toHaveLength(0);
  });

  it('B15: itiraz tedarikçiye e-postayla gider, imzalı bağlantıdan cevaplanır', async () => {
    const inv = await create(purchase({ lines: [{ productName: 'Kasa', quantity: 1, unit: 'adet', unitPrice: 50_000, vatRate: 20 }] }));
    await api(A).post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    const d = (await api(A).post(`/finance/invoices/${inv.id}/disputes`).send({ raisedBy: 'US', reason: 'İki kasa eksik geldi', amount: 20_000 }).expect(201)).body;
    await api(B).post(`/finance/invoice-disputes/${d.id}/email`).send({}).expect(404);
    const before = mail.sent.length;
    const sent = (await api(A).post(`/finance/invoice-disputes/${d.id}/email`).send({}).expect(200)).body;
    expect(sent).toMatchObject({ emailedTo: 'muhasebe@hal.example', emailCount: 1 });
    const m = mail.sent[before];
    expect(m.to).toBe('muhasebe@hal.example');
    expect(m.subject).toContain(inv.documentNo);
    const token = /\/itiraz\/([^\s"<]+)/.exec(m.text)![1];
    await pub().get(`/public/itiraz/${token.slice(0, -2)}xx`).expect(403);
    await pub().get(`/public/mutabakat/${token}`).expect(403);
    const view = (await pub().get(`/public/itiraz/${token}`).expect(200)).body;
    expect(view).toMatchObject({ documentNo: inv.documentNo, amount: 20_000, reason: 'İki kasa eksik geldi', answerable: true, reply: null });
    await pub().post(`/public/itiraz/${token}/answer`).send({ reply: 'REJECTED', name: 'Ayşe' }).expect(400);
    const ans = (await pub().post(`/public/itiraz/${token}/answer`).send({ reply: 'REJECTED', note: 'Sevk irsaliyesinde imza var', name: 'Ayşe' }).expect(200)).body;
    expect(ans).toMatchObject({ reply: 'REJECTED', replyNote: 'Sevk irsaliyesinde imza var' });
    const panel = (await api(A).get(`/finance/invoices/${inv.id}/disputes`).expect(200)).body;
    expect(panel.open).toMatchObject({ partyReply: 'REJECTED', partyReplyName: 'Ayşe (Hal Sebze)', emailCount: 1 });
    expect(panel.open.linkOpenedAt).toBeTruthy();
    // Sonuçlanınca bağlantı cevap almaz.
    await api(A).post(`/finance/invoice-disputes/${d.id}/resolve`).send({ outcome: 'REJECTED', note: 'Tedarikçi irsaliye gösterdi' }).expect(200);
    await pub().post(`/public/itiraz/${token}/answer`).send({ reply: 'ACCEPTED', name: 'Ayşe' }).expect(409);
    await api(A).post(`/finance/invoice-disputes/${d.id}/email`).send({}).expect(409);
  });

  it('B5: KDV beyanname dönemi bekleyen belge varken kilitlenmez; kilitliyken o tarihe fatura girilmez, kapanış geri açılmaz', async () => {
    const day = inPrev(10);
    const approved = await create(purchase({ documentDate: day, lines: [{ productName: 'Bardak', quantity: 1, unit: 'adet', unitPrice: 10_000, vatRate: 20 }] }));
    await api(A).post(`/finance/invoices/${approved.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    const draft = await create(purchase({ documentDate: day }));
    const pv = (await api(A).get('/finance/vat-locks').query({ businessId: A.businessId, period: prevMonth }).expect(200)).body;
    expect(pv.preview).toMatchObject({ pendingInvoices: 1, locked: false });
    expect(pv.preview.totals.input).toBe(2_000);

    const refused = await api(A).post('/finance/vat-locks').send({ businessId: A.businessId, period: prevMonth }).expect(409);
    expect(refused.body.code).toBe('VAT_PENDING_INVOICES');
    await api(A).delete(`/finance/invoices/${draft.id}`).expect((r) => expect([200, 204]).toContain(r.status));
    await api(A).post('/finance/vat-locks').send({ businessId: A.businessId, period: TODAY.slice(0, 7) }).expect(409);
    await api(B).post('/finance/vat-locks').send({ businessId: A.businessId, period: prevMonth }).expect(404);
    const lock = (await api(A).post('/finance/vat-locks').send({ businessId: A.businessId, period: prevMonth, note: 'Beyanname verildi' }).expect(201)).body;
    expect(lock).toMatchObject({ inputVat: 2_000, outputVat: 0, payable: -2_000, lockedByName: expect.any(String) });
    await api(A).post('/finance/vat-locks').send({ businessId: A.businessId, period: prevMonth }).expect(409);

    const blocked = await api(A).post('/finance/invoices').send(purchase({ documentDate: day })).expect(409);
    expect(blocked.body.code).toBe('VAT_PERIOD_LOCKED');
    await api(A).post(`/finance/invoices/${approved.id}/unapprove`).send({ reason: 'Düzeltme gerekecek' }).expect(409);
    // Bugünkü belge etkilenmez.
    await api(A).post('/finance/invoices').send(purchase()).expect(201);

    // Kilitli dönemin maliyet kapanışı geri açılamaz.
    const closed = (await api(A).post('/accounting/periods/close').send({ businessId: A.businessId, period: prevMonth, acceptPending: true }).expect(201)).body;
    await api(A).post(`/accounting/periods/${closed.id}/reopen`).send({ reason: 'Geç gelen fatura eklenecek' }).expect(409);

    await api(A).post(`/finance/vat-locks/${lock.id}/unlock`).send({ reason: 'kıs' }).expect(400);
    const un = (await api(A).post(`/finance/vat-locks/${lock.id}/unlock`).send({ reason: 'Düzeltme beyannamesi verilecek' }).expect(200)).body;
    expect(un.unlockedAt).toBeTruthy();
    await api(A).post(`/accounting/periods/${closed.id}/reopen`).send({ reason: 'Geç gelen fatura eklenecek' }).expect(201);
    await api(A).post('/finance/invoices').send(purchase({ documentDate: day })).expect(201);
    const trail = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'finance.vat_period_%' ORDER BY created_at`, [A.accountId]);
    expect(trail.rows.map((r) => r.action)).toEqual(['finance.vat_period_locked', 'finance.vat_period_unlocked']);
  });

  it('A15: birim maliyeti önceki hesaplamaya göre eşiği aşan reçete işaretlenir ve süzülür', async () => {
    const kg = ((await api(A).get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[]).find((u) => u.abbreviation === 'kg')!.id;
    const catId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    const sut = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catId, name: 'Süt', unitId: kg }).expect(201)).body.id;
    await api(A).post(`/stock/products/${sut}/costs`).send({ unitCost: 1_000, unitId: kg }).expect((r) => expect([200, 201]).toContain(r.status));
    const recipe = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', name: 'Sütlaç', lines: [{ productId: sut, quantity: 1, unitId: kg }] }).expect(201)).body;
    await api(A).post('/stock/costs/recalculate').send({ businessId: A.businessId }).expect((r) => expect([200, 201]).toContain(r.status));
    await api(A).post(`/stock/products/${sut}/costs`).send({ unitCost: 1_300, unitId: kg }).expect((r) => expect([200, 201]).toContain(r.status));
    const list = (await api(A).get('/stock/costs').query({ businessId: A.businessId }).expect(200)).body;
    const row = list.items.find((i: { id: string }) => i.id === recipe.id);
    expect(row).toMatchObject({ cost: 1_300, costBaseline: 1_000, costChangePct: 30, costJump: true });
    expect(list.total.costJump).toBe(1);
    const only = (await api(A).get('/stock/costs').query({ businessId: A.businessId, jump: true }).expect(200)).body;
    expect(only.items.map((i: { id: string }) => i.id)).toEqual([recipe.id]);
    await api(A).put('/finance/control-settings').send({ businessId: A.businessId, costJumpPct: 40 }).expect(200);
    const relaxed = (await api(A).get('/stock/costs').query({ businessId: A.businessId, jump: true }).expect(200)).body;
    expect(relaxed.items).toHaveLength(0);
  });

  it('A8 (t-onarim): onay penceresinden geçmeyen transfer alış faturası durmaz, sapması denetim kaydına düşer', async () => {
    const kg = ((await api(A).get('/stock/units').expect(200)).body.items as { abbreviation: string; id: string }[]).find((u) => u.abbreviation === 'kg')!.id;
    const catId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const un = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: catId, name: 'Un', unitId: kg }).expect(201)).body.id;
    const branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Şube iki' }).expect(201)).body.id;
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items as { id: string; branchId: string; isSales: boolean }[];
    const source = whs.find((w) => w.branchId === A.branchId && w.isSales)!.id;
    const target = whs.find((w) => w.branchId === branch2 && w.isSales)!.id;
    const bought = await create(purchase({ stockWarehouseId: source, lines: [{ productName: 'Un', quantity: 10, unit: 'kg', unitPrice: 2_000, vatRate: 1, stockProductId: un, stockUnitId: kg }] }));
    await api(A).post(`/finance/invoices/${bought.id}/approve`).expect(200);
    const recorded = async () => (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'ledger.invoice_price_deviation_recorded'`, [A.accountId])).rows;
    expect(await recorded()).toHaveLength(0);
    // Eşik %50 (önceki test): iç transfer fiyatı son alışın üç katı.
    const res = await api(A)
      .post('/stock/transfers')
      .send({ sourceWarehouseId: source, targetWarehouseId: target, receiveNow: true, invoiced: true, vatRate: 1, lines: [{ productId: un, quantity: 1, unitId: kg, unitPrice: 6_000 }] })
      .expect(201);
    const purchaseInv = res.body.invoices.find((i: { kind: string }) => i.kind === 'PURCHASE');
    expect(purchaseInv.status).toBe('APPROVED');
    const rows = await recorded();
    expect(rows).toHaveLength(1);
    expect(rows[0].meta).toMatchObject({ source: 'STOCK_TRANSFER', threshold: 50, lines: [{ product: 'Un', changePct: 200 }] });
  });
});
