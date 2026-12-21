/**
 * s-finans: döviz banka hesabı (elle kur, iki para biriminde bakiye, TL'ye
 * çevrilerek cari eşleme), ekstre satırından gider açma ve geri alma, çek
 * görüntüsü eki, vergi takviminde dinî bayram kaydırması, gelir kaynağına göre
 * gider grafiği ve cari ekstrede iskonto toplamı; başka hesabın erişememesi.
 */
import { INestApplication } from '@nestjs/common';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp } from './helpers';

const TZ = 'Europe/Istanbul';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4 cek on yuz');

describe('s-finans: döviz hesabı, satırdan gider, çek görüntüsü', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  const api = (s: SignedUp) => as(app, s.token, s.accountId);
  let supplierId: string;
  let usdId: string;
  let tryId: string;
  let categoryId: string;

  beforeAll(async () => {
    app = await createTestApp({ mail: new MemoryMailSender() });
    A = await signup(app, 'Döviz Kafe');
    B = await signup(app, 'Komşu Kafe');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Global Ekipman Ltd', isSupplier: true }).expect(201)).body.id;
    const cats = (await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items;
    categoryId = cats[0].id;
  });
  afterAll(async () => {
    await app.close();
  });

  it('döviz hesabı: kur zorunlu değil ama TL karşılığı kurla hesaplanır; TL hesabına kur girilmez', async () => {
    await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'TL', fxRate: 30 }).expect(400);
    await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'Yen', currency: 'JPY' }).expect(400);
    const usd = (await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'Dolar hesabı', currency: 'USD', openingBalance: 100_000, openingDate: plus(today(), -30) }).expect(201)).body;
    usdId = usd.id;
    expect(usd).toMatchObject({ currency: 'USD', fxRate: null, balance: 100_000, balanceTry: null });
    tryId = (await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'TL hesabı', openingBalance: 500_000, openingDate: plus(today(), -30) }).expect(201)).body.id;

    // Kur girilmeden hazine toplamına girmez ve ayrıca bildirilir.
    const t0 = (await api(A).get('/finance/treasury').expect(200)).body;
    expect(t0.banks.total).toBe(500_000);
    expect(t0.banks.withoutRate).toEqual(['Dolar hesabı']);

    const upd = (await api(A).patch(`/finance/bank-accounts/${usdId}`).send({ fxRate: 32.5 }).expect(200)).body;
    expect(upd).toMatchObject({ fxRate: 32.5, balance: 100_000, balanceTry: 3_250_000 });
    expect(upd.fxRateDate).toBe(today());
    const t1 = (await api(A).get('/finance/treasury').expect(200)).body;
    expect(t1.banks.total).toBe(500_000 + 3_250_000);
    expect(t1.banks.accounts.find((b: { id: string }) => b.id === usdId)).toMatchObject({ currency: 'USD', balanceFx: 100_000, balance: 3_250_000 });
  });

  it('döviz satırı cariye TL karşılığıyla eşlenir, kur satıra yazılır; satırı olan hesabın para birimi değişmez', async () => {
    const d = plus(today(), -2);
    await api(A)
      .post(`/finance/bank-accounts/${usdId}/imports`)
      .send({ fileName: 'usd.sta', rows: [{ date: d, description: 'OUTGOING SWIFT GLOBAL', amount: -20_000 }, { date: d, description: 'BANK FEE', amount: -1_500 }] })
      .expect(201);
    await api(A).patch(`/finance/bank-accounts/${usdId}`).send({ currency: 'EUR' }).expect(409);
    const lines = (await api(A).get('/finance/bank-lines').query({ bankAccountId: usdId }).expect(200)).body.items;
    const swift = lines.find((l: { description: string }) => l.description.includes('SWIFT'));
    expect(swift).toMatchObject({ currency: 'USD', amount: -20_000, amountTry: -650_000 });
    const m = (await api(A).post(`/finance/bank-lines/${swift.id}/match`).send({ kind: 'PARTY', partyId: supplierId }).expect(200)).body;
    expect(m).toMatchObject({ status: 'MATCHED', fxRate: 32.5, amountTry: -650_000 });
    const party = (await api(A).get(`/finance/parties/${supplierId}`).expect(200)).body;
    expect(party.payable).toBe(-650_000);
    // Kur sonradan değişse de eşlenmiş satırın TL karşılığı eşleme kuruyla kalır.
    await api(A).patch(`/finance/bank-accounts/${usdId}`).send({ fxRate: 40 }).expect(200);
    const again = (await api(A).get('/finance/bank-lines').query({ bankAccountId: usdId, status: 'MATCHED' }).expect(200)).body.items[0];
    expect(again.amountTry).toBe(-650_000);
  });

  it('eşleşmeyen çıkış satırından gider açılır (TL ve döviz); geri alınca gider silinir', async () => {
    const d = plus(today(), -1);
    await api(A)
      .post(`/finance/bank-accounts/${tryId}/imports`)
      .send({ fileName: 'tl.xlsx', rows: [{ date: d, description: 'ELEKTRIK FATURASI OTOMATIK', amount: -84_500, counterpartyName: 'Elektrik Dağıtım AŞ' }, { date: d, description: 'GELEN HAVALE', amount: 10_000 }] })
      .expect(201);
    const lines = (await api(A).get('/finance/bank-lines').query({ bankAccountId: tryId }).expect(200)).body.items;
    const out = lines.find((l: { amount: number }) => l.amount < 0);
    const inn = lines.find((l: { amount: number }) => l.amount > 0);
    await api(A).post(`/finance/bank-lines/${inn.id}/expense`).send({ categoryId }).expect(400);
    await api(A).post(`/finance/bank-lines/${out.id}/expense`).send({ categoryId: B.businessId }).expect(400);

    const res = (await api(A).post(`/finance/bank-lines/${out.id}/expense`).send({ categoryId, note: 'otomatik ödeme' }).expect(200)).body;
    expect(res).toMatchObject({ status: 'MATCHED', match: { kind: 'EXPENSE', expenseCreated: true } });
    await api(A).post(`/finance/bank-lines/${out.id}/expense`).send({ categoryId }).expect(409);
    const exps = (await api(A).get('/finance/expenses').query({ from: plus(today(), -5), to: today() }).expect(200)).body.items;
    const e = exps.find((x: { id: string }) => x.id === res.match.expenseId);
    expect(e).toMatchObject({ amount: 84_500, paymentMethod: 'BANK_TRANSFER', supplierName: 'Elektrik Dağıtım AŞ', businessDate: d });

    // Döviz satırından gider: güncel kurla (40) TL'ye çevrilir.
    const fee = (await api(A).get('/finance/bank-lines').query({ bankAccountId: usdId, status: 'OPEN' }).expect(200)).body.items[0];
    const feeRes = (await api(A).post(`/finance/bank-lines/${fee.id}/expense`).send({ categoryId, description: 'Banka masrafı' }).expect(200)).body;
    const feeExp = (await api(A).get('/finance/expenses').query({ from: plus(today(), -5), to: today() }).expect(200)).body.items.find((x: { id: string }) => x.id === feeRes.match.expenseId);
    expect(feeExp.amount).toBe(60_000);
    expect(feeExp.description).toContain('USD');

    // Geri alma: satır açılır, gider silinir.
    await api(A).post(`/finance/bank-lines/${out.id}/unmatch`).send({ reason: 'Yanlış kategori' }).expect(200);
    const after = (await api(A).get('/finance/expenses').query({ from: plus(today(), -5), to: today() }).expect(200)).body.items;
    expect(after.find((x: { id: string }) => x.id === res.match.expenseId)).toBeUndefined();
    // Başka hesap bu satırdan gider açamaz.
    await api(B).post(`/finance/bank-lines/${out.id}/expense`).send({ categoryId }).expect(404);
  });

  it('çek görüntüsü eklenir, ayrıntıda ve listede görünür; başka hesap göremez', async () => {
    const chq = (
      await api(A)
        .post('/finance/cheques')
        .send({ branchId: A.branchId, direction: 'ISSUED', instrument: 'CHEQUE', partyId: supplierId, serialNo: 'G-77', bankName: 'Örnek Bank', amount: 50_000, issueDate: today(), dueDate: plus(today(), 20) })
        .expect(201)
    ).body;
    const up = (await api(A).post(`/finance/documents/CHEQUE/${chq.id}`).attach('file', PDF, 'cek.pdf').expect(201)).body;
    const det = (await api(A).get(`/finance/cheques/${chq.id}`).expect(200)).body;
    expect(det.documents).toHaveLength(1);
    expect(det.canAttach).toBe(true);
    const list = (await api(A).get('/finance/cheques').query({ direction: 'ISSUED' }).expect(200)).body.items;
    expect(list.find((c: { id: string }) => c.id === chq.id).imageCount).toBe(1);
    await api(A).get(`/finance/documents/${up.id}`).expect(200);
    await api(B).get(`/finance/documents/${up.id}`).expect(404);
    await api(B).post(`/finance/documents/CHEQUE/${chq.id}`).attach('file', PDF, 'cek.pdf').expect(404);
    await api(A).delete(`/finance/documents/${up.id}`).expect(204);
  });

  it('vergi takvimi: dinî bayrama denk gelen son gün kayar ve nedeni yazılır', async () => {
    // 2027 Haziran KDV beyanı: 28 Haziran 2027 Pazartesi (bayram yok, kaymaz). Mart 2027 muhtasar: 26 Nisan.
    // Kurban Bayramı 2027: 16-19 Mayıs. Nisan 2027 KDV: 28 Mayıs (kaymaz); SGK Nisan ay sonu: 31 Mayıs.
    // Bayram kaydırmasını göstermek için özel kayıt yerine üretimi kullanırız: 2026 Şubat KDV son günü 28 Mart 2026 Cumartesi.
    const g = (await api(A).post('/finance/tax-calendar/generate').send({ businessId: A.businessId, year: 2026, kinds: ['KDV'] }).expect(200)).body;
    expect(g.created).toBeGreaterThan(0);
    const cal = (await api(A).get('/finance/tax-calendar').query({ year: 2026 }).expect(200)).body;
    const items = cal.entries;
    // Nisan 2026 KDV: 28 Mayıs 2026 Perşembe → Kurban Bayramı (27-30 Mayıs) → 31 Mayıs Pazar → 1 Haziran.
    const april = items.find((x: { kind: string; period: string }) => x.kind === 'KDV' && x.period === '2026-04');
    expect(april).toMatchObject({ originalDueDate: '2026-05-28', dueDate: '2026-06-01' });
    expect(april.shiftReason).toContain('Kurban Bayramı');
  });

  it('gider grafiği gelir kaynağını ayırır; cari ekstre iskonto toplamını verir', async () => {
    const chart = (await api(A).get('/finance/reports/expenses').query({ from: plus(today(), -5), to: today() }).expect(200)).body;
    expect(chart.revenueSources).toEqual({ till: 0, manual: 0, collection: 0 });
    expect(chart.revenueSourceLabels.collection).toBe('Cari tahsilat');
    expect(chart.buckets[0].revenueBySource).toEqual({ till: 0, manual: 0, collection: 0 });
    const st = (await api(A).get(`/finance/parties/${supplierId}/statement`).expect(200)).body;
    expect(st.discount).toBe(0);
    expect(st.rows[0]).toHaveProperty('settlementDiscount');
  });
});
