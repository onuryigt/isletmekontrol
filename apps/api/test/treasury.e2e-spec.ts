/**
 * Banka, çek/senet, hazine ve vergi takvimi: ekstre içe aktarma (yineleme ve
 * hatalı satır), bilinen IBAN ile öneri, eşlemenin cari bakiyeye etkisi ve
 * geri alınması, toplu onay, çek durum geçişleri ve cari etkisi, haftalık
 * nakit akışı, vergi takvimi üretimi, hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp } from './helpers';

const TZ = 'Europe/Istanbul';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const IBAN_SUPPLIER = 'TR330006100519786457841326';
const IBAN_CUSTOMER = 'TR440006200000000000012345';

describe('banka, çek ve hazine', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  const api = (s: SignedUp) => as(app, s.token, s.accountId);
  let supplierId: string;
  let customerId: string;
  let bankId: string;

  const approvedInvoice = async (kind: 'PURCHASE' | 'SALES', partyId: string, documentNo: string, unitPrice: number) => {
    const inv = (
      await api(A)
        .post('/finance/invoices')
        .send({
          branchId: A.branchId,
          kind,
          partyType: kind === 'PURCHASE' ? 'SUPPLIER' : 'CUSTOMER',
          partyId,
          documentNo,
          documentDate: plus(today(), -10),
          dueDate: plus(today(), 3),
          lines: [{ productName: 'Mal', quantity: 1, unit: 'adet', unitPrice, vatRate: 0 }],
        })
        .expect(201)
    ).body;
    // u-muhasebe A8: aynı cari ve kalem adıyla farklı tutarlar girildiğinden sapma onayı gönderilir.
    await api(A).post(`/finance/invoices/${inv.id}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    return inv.id as string;
  };
  const party = async (id: string) => (await api(A).get(`/finance/parties/${id}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp({ mail: new MemoryMailSender() });
    A = await signup(app, 'Banka Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Yıldız Gıda Ltd. Şti.', isSupplier: true }).expect(201)).body.id;
    customerId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Deniz Catering', isCustomer: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await app.close();
  });

  it('modül kapalıysa uçlar 403 döner', async () => {
    const C = await signup(app, 'Kapalı Kafe');
    const res = await api(C).get('/finance/bank-accounts').expect(403);
    expect(JSON.stringify(res.body)).toContain('MODULE_DISABLED');
  });

  it('banka hesabı: IBAN sağlaması denetlenir, boşluklu yazım sadeleşir', async () => {
    await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'Ana hesap', iban: 'TR33 0006 1005 1978 6457 8413 27' }).expect(400);
    const acc = (
      await api(A)
        .post('/finance/bank-accounts')
        .send({ branchId: A.branchId, name: 'Ana hesap', bankName: 'Örnek Bank', iban: 'tr24 0001 5001 5800 7299 9999 99', openingBalance: 1_000_000, openingDate: plus(today(), -30) })
        .expect(201)
    ).body;
    expect(acc.iban).toBe('TR240001500158007299999999');
    bankId = acc.id;
    await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'Kopya', iban: 'TR240001500158007299999999' }).expect(409);
    const list = (await api(A).get('/finance/bank-accounts').expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Ana hesap', balance: 1_000_000, openCount: 0, canManage: true, canApprove: true });
  });

  it('ekstre içe aktarma: hatalı satır atlanır, aynı dosya ikinci kez yazılmaz', async () => {
    await api(A).post('/finance/known-ibans').send({ businessId: A.businessId, iban: IBAN_SUPPLIER, partyId: supplierId, label: 'Yıldız' }).expect(201);
    const d = plus(today(), -2);
    const rows = [
      { date: d, description: 'GIDEN EFT YILDIZ GIDA', amount: -120_000, counterpartyIban: IBAN_SUPPLIER },
      { date: d, description: 'GELEN HAVALE DENIZ CATERING S-1', amount: 80_000, counterpartyIban: IBAN_CUSTOMER },
      { date: d, description: 'KART KOMISYONU', amount: -1_500 },
      { date: d, description: 'KART KOMISYONU', amount: -1_500 }, // aynı gün iki eşit satır: ikisi de yazılır
      { date: '2026-02-30', description: 'BOZUK', amount: 100 },
      { date: d, description: 'SIFIR', amount: 0 },
    ];
    const first = (await api(A).post(`/finance/bank-accounts/${bankId}/imports`).send({ fileName: 'ekstre.xlsx', rows }).expect(201)).body;
    expect(first).toMatchObject({ created: 4, duplicates: 0 });
    expect(first.skipped.map((s: { row: number }) => s.row)).toEqual([5, 6]);
    const again = (await api(A).post(`/finance/bank-accounts/${bankId}/imports`).send({ fileName: 'ekstre.xlsx', rows }).expect(201)).body;
    expect(again).toMatchObject({ created: 0, duplicates: 4, importId: null });

    const acc = (await api(A).get('/finance/bank-accounts').expect(200)).body[0];
    expect(acc).toMatchObject({ balance: 1_000_000 - 120_000 + 80_000 - 3_000, lineCount: 4, openCount: 4 });
    const imports = (await api(A).get(`/finance/bank-accounts/${bankId}/imports`).expect(200)).body;
    expect(imports).toHaveLength(1);
    expect(imports[0]).toMatchObject({ created: 4, undoable: true });
  });

  it('bilinen IBAN + açık fatura: yüksek güvenli öneri; eşleme bakiyeyi kapatır, geri alma geri getirir', async () => {
    const invoiceId = await approvedInvoice('PURCHASE', supplierId, 'YG-001', 120_000);
    expect((await party(supplierId)).payable).toBe(120_000);

    const lines = (await api(A).get('/finance/bank-lines').query({ bankAccountId: bankId, status: 'OPEN', direction: 'OUT' }).expect(200)).body;
    const line = lines.items.find((l: { amount: number }) => l.amount === -120_000);
    expect(line.suggestions[0]).toMatchObject({ kind: 'PARTY', partyId: supplierId, invoiceId, confidence: 'HIGH' });
    expect(line.suggestions[0].reasons).toContain('Bilinen IBAN');
    expect(lines.totals).toMatchObject({ open: 3, matched: 0 });

    const matched = (await api(A).post(`/finance/bank-lines/${line.id}/match`).send({ kind: 'PARTY', partyId: supplierId, invoiceIds: [invoiceId] }).expect(200)).body;
    expect(matched.status).toBe('MATCHED');
    expect(matched.match).toMatchObject({ kind: 'PARTY', partyName: 'Yıldız Gıda Ltd. Şti.' });
    expect(matched.match.documentNo).toMatch(/^BNK-/);
    expect((await party(supplierId)).payable).toBe(0);
    await api(A).post(`/finance/bank-lines/${line.id}/match`).send({ kind: 'PARTY', partyId: supplierId }).expect(409);

    // Eşlenmiş satırı olan içe aktarma geri alınamaz.
    const imp = (await api(A).get(`/finance/bank-accounts/${bankId}/imports`).expect(200)).body[0];
    expect(imp).toMatchObject({ matchedCount: 1, undoable: false });
    await api(A).delete(`/finance/bank-imports/${imp.id}`).expect(409);

    await api(A).post(`/finance/bank-lines/${line.id}/unmatch`).send({ reason: 'x' }).expect(400);
    const undone = (await api(A).post(`/finance/bank-lines/${line.id}/unmatch`).send({ reason: 'Yanlış cari' }).expect(200)).body;
    expect(undone).toMatchObject({ status: 'OPEN', match: null });
    expect((await party(supplierId)).payable).toBe(120_000);
    const doc = (await api(A).get(`/finance/invoices/${matched.match.documentId}`).expect(200)).body;
    expect(doc.status).toBe('CANCELLED');

    const logs = (await api(A).get('/account/audit-logs').query({ action: 'bank.line_unmatched' }).expect(200)).body;
    expect(JSON.stringify(logs)).toContain('Yanlış cari');
  });

  it('toplu onay yalnız güçlü öneriyi uygular, IBAN’ı hatırlar; yok sayma not ister', async () => {
    await approvedInvoice('SALES', customerId, 'S-1', 80_000);
    const lines = (await api(A).get('/finance/bank-lines').query({ bankAccountId: bankId, status: 'OPEN' }).expect(200)).body.items;
    const ids = lines.map((l: { id: string }) => l.id);
    const res = (await api(A).post('/finance/bank-lines/confirm').send({ lineIds: ids, rememberIban: true }).expect(200)).body;
    // Tedarikçi ödemesi (bilinen IBAN) ve müşteri tahsilatı (ad + fatura no + tutar) onaylanır; komisyonlar atlanır.
    expect(res.confirmed).toBe(2);
    expect(res.skipped).toHaveLength(2);
    expect((await party(customerId)).receivable).toBe(0);
    const known = (await api(A).get('/finance/known-ibans').expect(200)).body;
    expect(known.map((k: { iban: string }) => k.iban).sort()).toEqual([IBAN_SUPPLIER, IBAN_CUSTOMER].sort());

    const fee = lines.find((l: { description: string }) => l.description === 'KART KOMISYONU');
    await api(A).post(`/finance/bank-lines/${fee.id}/ignore`).send({ note: '' }).expect(400);
    const ignored = (await api(A).post(`/finance/bank-lines/${fee.id}/ignore`).send({ note: 'Banka masrafı' }).expect(200)).body;
    expect(ignored).toMatchObject({ status: 'IGNORED', match: { kind: 'IGNORED', note: 'Banka masrafı' } });

    const file = await api(A).get('/finance/bank-lines/export').query({ bankAccountId: bankId, format: 'csv' }).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    expect(file.text).toContain('Banka masrafı');
  });

  it('alınan çek: kayıt tahsilat yazar, ciro tedarikçiye ödeme, karşılıksız ikisini de geri alır', async () => {
    await approvedInvoice('SALES', customerId, 'S-2', 300_000);
    await approvedInvoice('PURCHASE', supplierId, 'YG-002', 300_000);
    const before = { r: (await party(customerId)).receivable, p: (await party(supplierId)).payable };

    const due = plus(today(), 10);
    const chq = (
      await api(A)
        .post('/finance/cheques')
        .send({ branchId: A.branchId, direction: 'RECEIVED', instrument: 'CHEQUE', partyId: customerId, serialNo: '7788991', bankName: 'Örnek Bank', amount: 300_000, issueDate: today(), dueDate: due })
        .expect(201)
    ).body;
    expect(chq).toMatchObject({ status: 'PORTFOLIO', statusLabel: 'Portföyde', daysToDue: 10 });
    expect(chq.next.map((s: { to: string }) => s.to)).toEqual(['COLLECTED', 'ENDORSED', 'BOUNCED', 'RETURNED']);
    expect((await party(customerId)).receivable).toBe(before.r - 300_000);
    // Tedarikçiye verilemez: alınan çek müşteriden gelir.
    await api(A).post('/finance/cheques').send({ branchId: A.branchId, direction: 'RECEIVED', instrument: 'NOTE', partyId: supplierId, serialNo: 'S1', amount: 100, issueDate: today(), dueDate: due }).expect(400);

    await api(A).post(`/finance/cheques/${chq.id}/transition`).send({ to: 'ENDORSED' }).expect(400);
    await api(A).post(`/finance/cheques/${chq.id}/transition`).send({ to: 'PAID' }).expect(409);
    const endorsed = (await api(A).post(`/finance/cheques/${chq.id}/transition`).send({ to: 'ENDORSED', partyId: supplierId }).expect(200)).body;
    expect(endorsed).toMatchObject({ status: 'ENDORSED', endorsedToName: 'Yıldız Gıda Ltd. Şti.' });
    expect((await party(supplierId)).payable).toBe(before.p - 300_000);

    await api(A).post(`/finance/cheques/${chq.id}/transition`).send({ to: 'BOUNCED' }).expect(400);
    const bounced = (await api(A).post(`/finance/cheques/${chq.id}/transition`).send({ to: 'BOUNCED', note: 'Hesapta karşılığı yok' }).expect(200)).body;
    expect(bounced.status).toBe('BOUNCED');
    expect(bounced.history.map((h: { to: string }) => h.to)).toEqual(['PORTFOLIO', 'ENDORSED', 'BOUNCED']);
    expect(bounced.history[2].effect).toContain('geri alındı');
    expect((await party(customerId)).receivable).toBe(before.r);
    expect((await party(supplierId)).payable).toBe(before.p);

    const list = (await api(A).get('/finance/cheques').query({ direction: 'RECEIVED' }).expect(200)).body;
    expect(list.items).toHaveLength(1);

    // Aynı anda gelen eş kayıtlardan biri yazılır; cariye tek tahsilat düşer.
    const twin = { branchId: A.branchId, direction: 'RECEIVED', instrument: 'CHEQUE', partyId: customerId, serialNo: 'ESZ-1', amount: 100, issueDate: today(), dueDate: due };
    const twins = await Promise.all([1, 2, 3, 4].map(() => api(A).post('/finance/cheques').send(twin)));
    expect(twins.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    const kept = twins.find((r) => r.status === 201)!.body.id;
    await api(A).post(`/finance/cheques/${kept}/transition`).send({ to: 'RETURNED', note: 'Deneme kaydı' }).expect(200);
  });

  it('verilen çek ödeme yazar; vadede banka satırıyla eşlenince "ödendi" olur', async () => {
    const before = (await party(supplierId)).payable;
    const chq = (
      await api(A)
        .post('/finance/cheques')
        .send({ branchId: A.branchId, direction: 'ISSUED', instrument: 'CHEQUE', partyId: supplierId, serialNo: 'V-1001', amount: 50_000, issueDate: plus(today(), -5), dueDate: plus(today(), -1) })
        .expect(201)
    ).body;
    expect(chq.status).toBe('ISSUED');
    expect((await party(supplierId)).payable).toBe(before - 50_000);

    const totals = (await api(A).get('/finance/cheques').expect(200)).body.totals;
    expect(totals).toMatchObject({ issuedOutstanding: 50_000, issuedOutstandingCount: 1, overdueCount: 1 });

    await api(A).post(`/finance/bank-accounts/${bankId}/imports`).send({ fileName: 'ek2.csv', rows: [{ date: plus(today(), -1), description: 'CEK ODEMESI V-1001', amount: -50_000 }] }).expect(201);
    const line = (await api(A).get('/finance/bank-lines').query({ q: 'V-1001' }).expect(200)).body.items[0];
    expect(line.suggestions[0]).toMatchObject({ kind: 'CHEQUE', chequeId: chq.id });
    await api(A).post(`/finance/bank-lines/${line.id}/match`).send({ kind: 'CHEQUE', chequeId: chq.id }).expect(200);
    const paid = (await api(A).get(`/finance/cheques/${chq.id}`).expect(200)).body;
    expect(paid).toMatchObject({ status: 'PAID', bankAccountName: 'Ana hesap', next: [] });
    // Cari etkisi kayıtta yazıldı: ödendi işareti bakiyeyi ikinci kez değiştirmez.
    expect((await party(supplierId)).payable).toBe(before - 50_000);

    await api(A).post(`/finance/bank-lines/${line.id}/unmatch`).send({ reason: 'Yanlış satır' }).expect(200);
    expect((await api(A).get(`/finance/cheques/${chq.id}`).expect(200)).body.status).toBe('ISSUED');
  });

  it('hazine: pozisyon ve haftalık nakit akışı', async () => {
    await api(A).post('/finance/tax-calendar').send({ businessId: A.businessId, title: 'KDV ödemesi', dueDate: plus(today(), 8), amount: 2_000_000 }).expect(201);
    const t = (await api(A).get('/finance/treasury').query({ weeks: 4 }).expect(200)).body;
    expect(t.weeks).toHaveLength(4);
    expect(t.banks.total).toBe((await api(A).get('/finance/bank-accounts').expect(200)).body[0].balance);
    expect(t.cheques).toMatchObject({ issuedOutstanding: 50_000, issuedCount: 1 });
    expect(t.position).toBe(t.cash.total + t.banks.total + t.cheques.receivedPortfolio - t.cheques.issuedOutstanding);
    const taxWeek = t.weeks.find((w: { outflow: { taxes: number } }) => w.outflow.taxes > 0);
    expect(taxWeek.outflow.taxes).toBe(2_000_000);
    // 20.000 TL vergi bakiyeyi eksiye düşürür: en düşük kapanış uyarısı.
    expect(t.lowestClosing.amount).toBeLessThan(0);
    expect(t.items.some((i: { source: string; label: string }) => i.source === 'TAX' && i.label === 'KDV ödemesi')).toBe(true);
    const x = await api(A).get('/finance/treasury/export').query({ format: 'xlsx' }).expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
  });

  it('vergi takvimi: üretim tekrarlanmaz, tamamla / yeniden aç, .ics', async () => {
    const year = Number(today().slice(0, 4)) + 1;
    const g1 = (await api(A).post('/finance/tax-calendar/generate').send({ businessId: A.businessId, year, kinds: ['KDV', 'GECICI'] }).expect(200)).body;
    expect(g1).toEqual({ created: 15, existing: 0 });
    const g2 = (await api(A).post('/finance/tax-calendar/generate').send({ businessId: A.businessId, year, kinds: ['KDV', 'MUHSGK'] }).expect(200)).body;
    expect(g2).toEqual({ created: 12, existing: 12 });
    await api(A).post('/finance/tax-calendar/generate').send({ businessId: A.businessId, year, kinds: ['UYDURMA'] }).expect(400);

    const cal = (await api(A).get('/finance/tax-calendar').query({ year }).expect(200)).body;
    const kdvJan = cal.entries.find((e: { kind: string; period: string }) => e.kind === 'KDV' && e.period === `${year}-01`);
    expect(kdvJan).toMatchObject({ kindLabel: 'KDV beyannamesi', originalDueDate: `${year}-02-28`, status: 'OPEN', canManage: true });
    expect(kdvJan.dueDate >= kdvJan.originalDueDate).toBe(true);

    const done = (await api(A).post(`/finance/tax-calendar/${kdvJan.id}/done`).send({ paidAmount: 12_345 }).expect(200)).body;
    expect(done).toMatchObject({ status: 'DONE', state: 'DONE', paidAmount: 12_345 });
    await api(A).delete(`/finance/tax-calendar/${kdvJan.id}`).expect(409);
    await api(A).post(`/finance/tax-calendar/${kdvJan.id}/reopen`).send({ reason: 'Düzeltme beyannamesi' }).expect(200);

    const ics = await api(A).get('/finance/tax-calendar/ics').query({ year }).expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain('BEGIN:VCALENDAR');
    expect(ics.text).toContain(`DTSTART;VALUE=DATE:${kdvJan.dueDate.replace(/-/g, '')}`);
  });

  it('başka hesap bu kayıtları göremez ve değiştiremez', async () => {
    const line = (await api(A).get('/finance/bank-lines').expect(200)).body.items[0];
    expect((await api(B).get('/finance/bank-accounts').expect(200)).body).toEqual([]);
    expect((await api(B).get('/finance/bank-lines').expect(200)).body.items).toEqual([]);
    expect((await api(B).get('/finance/cheques').expect(200)).body.items).toEqual([]);
    await api(B).post(`/finance/bank-lines/${line.id}/ignore`).send({ note: 'başkası' }).expect(404);
    await api(B).post(`/finance/bank-accounts/${bankId}/imports`).send({ fileName: 'x.csv', rows: [{ date: today(), description: 'x', amount: 1 }] }).expect(404);
    const foreign = await api(B).post('/finance/known-ibans').send({ businessId: A.businessId, iban: IBAN_SUPPLIER, partyId: supplierId });
    expect([foreign.status, foreign.body.message]).toEqual([404, 'İşletme bulunamadı.']);
    // Başka hesabın işletmesine takvim üretilemez (yabancı anahtar hatasına düşmeden 404).
    await api(B).post('/finance/tax-calendar/generate').send({ businessId: A.businessId, year: 2030, kinds: ['KDV'] }).expect(404);
    await api(B).post('/finance/tax-calendar').send({ businessId: A.businessId, title: 'Sızma', dueDate: today() }).expect(404);
  });
});
