/**
 * k-merkez: merkez ofis muhasebesi (şube carisi, mahsup, ortak gider, ekstre
 * ve şube onayı), tarihli ücret çizelgesi ve dönem faturası, franchise günlük
 * raporu ve e-posta özetindeki bölümü. Hesap yalıtımı, şube kapsamı ve tek
 * işletmede kapalılık.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { FranchiseOfficeScheduler } from '../src/franchise-office/franchise-office.scheduler';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;
const M = '2027-01';

describe('merkez ofis muhasebesi ve franchise günlük raporu', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let besiktasId: string;
  let mgrToken: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const push = (key: string) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`);

  async function keyFor(branchId: string) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    return (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201)).body.key as string;
  }

  async function invite(roleName: string, branchId: string, name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('mrk'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const res = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return res.body.accessToken as string;
  }

  const daySales = (prefix: string, days: string[], total: number) =>
    days.map((d, i) => ({ externalId: `${prefix}${i}`, receiptNo: `${prefix}${i}`, soldAt: ist(d, '12:00'), total, items: [{ name: 'Latte', quantity: 1, unitPrice: total, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: total }] }));

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Merkez Zincir');
    B = await signup(app, 'Tek Kafe');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    besiktasId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Beşiktaş' }).expect(201)).body.id;
    mgrToken = await invite('Şube Müdürü', kadikoyId, 'Müdür Kadıköy');
    // Ocak 2027: Kadıköy her gün 100 TL (31 gün), Beşiktaş yalnız ilk 10 gün 300 TL.
    const jan = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
    await push(await keyFor(kadikoyId)).send({ sales: daySales('K', jan, 100) }).expect(200);
    await push(await keyFor(besiktasId)).send({ sales: daySales('B', jan.slice(0, 10), 300) }).expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('tek işletmeli hesapta kapalı; satış ya da finans izni olmayana kapalı', async () => {
    await api(B, B).get('/franchise-office/balances').expect(403);
    await api(B, B).get('/franchise-daily').query({ day: '2027-01-05' }).expect(403);
  });

  it('elle hareket, şubeler arası mahsup ve ortak gider; bakiyeler', async () => {
    const first = await api(A).post('/franchise-office/entries').send({ branchId: kadikoyId, kind: 'CHARGE', entryDate: '2027-01-05', amount: 50_000, description: 'Açılış eğitimi' });
    expect([first.status, first.body.message]).toEqual([201, undefined]);
    await api(A).post('/franchise-office/entries').send({ branchId: kadikoyId, kind: 'PAYMENT', entryDate: '2027-01-20', amount: 20_000, description: 'Havale' }).expect(201);
    await api(A).post('/franchise-office/entries').send({ branchId: kadikoyId, kind: 'ADJUSTMENT', entryDate: '2027-01-20', amount: 1_000, description: 'Tarafsız' }).expect(400);
    const tr = await api(A).post('/franchise-office/transfers').send({ fromBranchId: besiktasId, toBranchId: kadikoyId, entryDate: '2027-01-10', amount: 30_000, description: 'Kahve çekirdeği' }).expect(201);
    expect(tr.body.groupId).toBeTruthy();
    await api(A).post('/franchise-office/transfers').send({ fromBranchId: kadikoyId, toBranchId: kadikoyId, entryDate: '2027-01-10', amount: 1, description: 'x' }).expect(400);
    // Ortak gider ciro payına göre: Kadıköy 3.100 TL, Beşiktaş 3.000 TL ciro.
    const prev = await api(A).post('/franchise-office/shared-costs/preview').send({ branchIds: [kadikoyId, besiktasId], amount: 61_000, method: 'REVENUE', revenueFrom: '2027-01-01', revenueTo: '2027-01-31' }).expect(200);
    const share = Object.fromEntries(prev.body.rows.map((r: any) => [r.branchName, r.amount]));
    expect(share).toEqual({ Kadıköy: 31_000, Beşiktaş: 30_000 });
    await api(A).post('/franchise-office/shared-costs').send({ branchIds: [kadikoyId, besiktasId], amount: 61_000, method: 'REVENUE', revenueFrom: '2027-01-01', revenueTo: '2027-01-31', entryDate: '2027-01-31', description: 'Reklam' }).expect(201);

    const bal = await api(A).get('/franchise-office/balances').expect(200);
    const by = Object.fromEntries(bal.body.rows.map((r: any) => [r.branchName, r.balance]));
    expect(by['Kadıköy']).toBe(50_000 - 20_000 + 30_000 + 31_000);
    expect(by['Beşiktaş']).toBe(-30_000 + 30_000);
    expect(bal.body.totals.net).toBe(91_000);
  });

  it('ekstre: devir, yürüyen bakiye, mahsup karşı şubesi; iptal bütün fişi kaldırır', async () => {
    const s = await api(A).get(`/franchise-office/branches/${kadikoyId}/statement`).query({ from: '2027-01-06', to: '2027-01-31' }).expect(200);
    expect(s.body.opening).toBe(50_000);
    expect(s.body.closing).toBe(91_000);
    const t = s.body.lines.find((l: any) => l.kind === 'TRANSFER');
    expect(t.partners).toEqual(['Beşiktaş']);
    expect(s.body.lines.map((l: any) => l.balance)).toEqual([80_000, 60_000, 91_000]);

    await api({ token: mgrToken }).post(`/franchise-office/entries/${t.id}/void`).send({ reason: 'yanlış' }).expect(403);
    await api(A).post(`/franchise-office/entries/${t.id}/void`).send({ reason: 'Yanlış şube' }).expect(200);
    const after = await api(A).get('/franchise-office/balances').expect(200);
    const by = Object.fromEntries(after.body.rows.map((r: any) => [r.branchName, r.balance]));
    expect(by['Kadıköy']).toBe(61_000);
    expect(by['Beşiktaş']).toBe(30_000);
    await api(A).post(`/franchise-office/entries/${t.id}/void`).send({ reason: 'tekrar' }).expect(409);
  });

  it('şube müdürü yalnız kendi şubesini görür, ekstreyi onaylar ya da gerekçeyle itiraz eder', async () => {
    const bal = await api({ token: mgrToken }).get('/franchise-office/balances').expect(200);
    expect(bal.body.rows.map((r: any) => r.branchName)).toEqual(['Kadıköy']);
    // Şube düzeyinde finans yönetimi merkez carisine yazmaya yetmez.
    expect(bal.body.rows[0].canManage).toBe(false);
    await api({ token: mgrToken }).post('/franchise-office/entries').send({ branchId: kadikoyId, kind: 'PAYMENT', entryDate: '2027-01-20', amount: 1_000, description: 'Kendi ödemem' }).expect(403);
    await api({ token: mgrToken }).get(`/franchise-office/branches/${besiktasId}/statement`).query({ from: '2027-01-01', to: '2027-01-31' }).expect(403);
    await api({ token: mgrToken }).put(`/franchise-office/branches/${kadikoyId}/statement/answer`).send({ from: '2027-01-01', to: '2027-01-31', status: 'DISPUTED' }).expect(400);
    const ack = await api({ token: mgrToken }).put(`/franchise-office/branches/${kadikoyId}/statement/answer`).send({ from: '2027-01-01', to: '2027-01-31', status: 'DISPUTED', note: 'Reklam payı fazla' }).expect(200);
    expect(ack.body.closingBalance).toBe(61_000);
    const mine = await api({ token: mgrToken }).get(`/franchise-office/branches/${kadikoyId}/statement`).query({ from: '2027-01-01', to: '2027-01-31' }).expect(200);
    expect(mine.body.canAnswer).toBe(true);
  });

  it('merkez kullanıcısı şube adına ekstreye yanıt veremez', async () => {
    const s = await api(A).get(`/franchise-office/branches/${kadikoyId}/statement`).query({ from: '2027-01-01', to: '2027-01-31' }).expect(200);
    expect(s.body.canAnswer).toBe(false);
    const res = await api(A).put(`/franchise-office/branches/${kadikoyId}/statement/answer`).send({ from: '2027-01-01', to: '2027-01-31', status: 'CONFIRMED' }).expect(403);
    expect(res.body.message).toContain('şubenin kendi yetkilisi');
    // Şubenin itirazı yerinde durur.
    const after = await api(A).get(`/franchise-office/branches/${kadikoyId}/statement`).query({ from: '2027-01-01', to: '2027-01-31' }).expect(200);
    expect(after.body.ack).toMatchObject({ status: 'DISPUTED', userName: 'Müdür Kadıköy' });
  });

  it('tarihli ücret çizelgesi: ay ortası oran değişimi, şube oranına düşme, asgari tutar, sabit kalem; kesme cariye yazar, iptal geri alır', async () => {
    // Kadıköy: %5 1–15 Ocak, %6 16 Ocak'tan; pazarlama sabit 310 TL/ay 22 Ocak'tan.
    await api(A).post('/franchise-office/fees').send({ branchId: kadikoyId, kind: 'ROYALTY', name: 'Royalty', basis: 'PERCENT_NET', percent: 5, validFrom: '2026-12-01', validTo: '2027-01-15' }).expect(201);
    await api(A).post('/franchise-office/fees').send({ branchId: kadikoyId, kind: 'ROYALTY', name: 'Royalty', basis: 'PERCENT_NET', percent: 6, validFrom: '2027-01-16' }).expect(201);
    await api(A).post('/franchise-office/fees').send({ branchId: kadikoyId, kind: 'MARKETING', name: 'Pazarlama', basis: 'FIXED', amount: 31_000, validFrom: '2027-01-22' }).expect(201);
    // Beşiktaş: royalty oranı boş → satış raporundaki şube oranı (%4); hizmet %1, asgari 50 TL.
    await api(A).put(`/sales-reports-network/royalty-rates/${besiktasId}`).send({ percent: 4 }).expect(200);
    // Şube royalty oranı tarihli (s-rapor): 6 Ocak'tan %6.
    await api(A).put(`/sales-reports-network/royalty-rates/${besiktasId}`).send({ percent: 6, validFrom: '2027-01-06' }).expect(200);
    await api(A).post('/franchise-office/fees').send({ branchId: besiktasId, kind: 'ROYALTY', name: 'Royalty', basis: 'PERCENT_NET', validFrom: '2027-01-01' }).expect(201);
    await api(A).post('/franchise-office/fees').send({ branchId: besiktasId, kind: 'SERVICE', name: 'Yazılım hizmeti', basis: 'PERCENT_NET', percent: 1, minAmount: 5_000, validFrom: '2027-01-01' }).expect(201);
    await api(A).post('/franchise-office/fees').send({ branchId: besiktasId, kind: 'SERVICE', name: 'Eksik', basis: 'PERCENT_NET', validFrom: '2027-01-01' }).expect(400);
    await api({ token: mgrToken }).post('/franchise-office/fees').send({ branchId: kadikoyId, kind: 'OTHER', name: 'x', basis: 'FIXED', amount: 1, validFrom: '2027-01-01' }).expect(403);

    const gen = await api(A).post('/franchise-office/bills/generate').send({ month: M }).expect(200);
    expect(gen.body).toMatchObject({ created: 2, refreshed: 0 });
    const bills = (await api(A).get('/franchise-office/bills').query({ month: M }).expect(200)).body;
    const k = bills.find((b: any) => b.branchName === 'Kadıköy');
    const b = bills.find((x: any) => x.branchName === 'Beşiktaş');
    // Kadıköy: 15 gün × 100 TL × %5 = 75 TL; 16 gün × 100 TL × %6 = 96 TL; pazarlama 10/31 gün = 100 TL.
    expect(k.lines.map((l: any) => [l.kind, l.days, l.amount])).toEqual([
      ['ROYALTY', 15, 7_500],
      ['ROYALTY', 16, 9_600],
      ['MARKETING', 10, 10_000],
    ]);
    expect(k.total).toBe(27_100);
    expect(k.netRevenue).toBe(310_000);
    // Beşiktaş: 1–5 Ocak 1.500 TL × %4 = 60 TL; 6–31 Ocak 1.500 TL × %6 = 90 TL; hizmet %1 = 30 TL < 50 TL asgari.
    expect(b.lines.map((l: any) => [l.kind, l.rateBp, l.days, l.amount])).toEqual([
      ['ROYALTY', 400, 5, 6_000],
      ['ROYALTY', 600, 26, 9_000],
      ['SERVICE', 100, 31, 5_000],
    ]);
    expect(b.lines[2].note).toContain('Asgari tutar');

    // Merkez şubesi seçilmeden fatura kesilmez.
    expect((await api(A).post(`/franchise-office/bills/${k.id}/issue`).expect(400)).body.message).toContain('merkez şubesini');
    await api({ token: mgrToken }).put('/franchise-office/settings').send({ hqBranchId: A.branchId, vatRate: 20 }).expect(403);
    await api(A).put('/franchise-office/settings').send({ hqBranchId: kadikoyId, vatRate: 20 }).expect(409);
    await api(A).put('/franchise-office/settings').send({ hqBranchId: A.branchId, vatRate: 20 }).expect(200);
    expect((await api(A).get('/franchise-office/settings').expect(200)).body).toMatchObject({ hqBranchId: A.branchId, hqBranchName: 'Merkez', vatRate: 20, canManage: true });
    // Merkez şubesine ücret kalemi yazılmaz; carisi tutulmaz.
    await api(A).post('/franchise-office/fees').send({ branchId: A.branchId, kind: 'OTHER', name: 'x', basis: 'FIXED', amount: 1, validFrom: '2027-01-01' }).expect(400);
    expect((await api(A).get('/franchise-office/balances').expect(200)).body.rows.map((r: any) => r.branchName)).not.toContain('Merkez');

    const issued = await api(A).post(`/franchise-office/bills/${k.id}/issue`).expect(200);
    expect(issued.body).toMatchObject({ number: 'MRK-202701-0001', total: 27_100, vatTotal: 5_420, grandTotal: 32_520 });
    await api(A).post(`/franchise-office/bills/${k.id}/issue`).expect(409);
    // Fatura defteri: merkezde satış, şubede alış; ikisi de ücret faturasına bağlı ve onaylı.
    const inv = await db.query(`SELECT kind, status, branch_id, counter_branch_id, party_type, document_no, grand_total, vat_total FROM ledger_invoices WHERE franchise_fee_bill_id = $1 ORDER BY kind::text`, [k.id]);
    expect(inv.rows).toEqual([
      { kind: 'PURCHASE', status: 'APPROVED', branch_id: kadikoyId, counter_branch_id: A.branchId, party_type: 'BRANCH', document_no: 'MRK-202701-0001', grand_total: 32_520, vat_total: 5_420 },
      { kind: 'SALES', status: 'APPROVED', branch_id: A.branchId, counter_branch_id: kadikoyId, party_type: 'BRANCH', document_no: 'MRK-202701-0001', grand_total: 32_520, vat_total: 5_420 },
    ]);
    // Belgeler fatura ekranından iptal edilemez: tek kaynak ücret faturası.
    const purchaseId = (await db.query(`SELECT id FROM ledger_invoices WHERE franchise_fee_bill_id = $1 AND kind = 'PURCHASE'`, [k.id])).rows[0].id;
    expect((await api(A).post(`/finance/invoices/${purchaseId}/cancel`).send({ reason: 'deneme' }).expect(409)).body.message).toContain('ücret faturasından');

    // Yevmiye: ücret faturası iki belgeyle, cari hareketler iki tarafta şube kırılımlı.
    const j = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: '2027-01-01', to: '2027-01-31' }).expect(200)).body;
    const fee = j.entries.filter((e: any) => e.documentNo === 'MRK-202701-0001');
    const acc = (e: any, code: string) => e.lines.filter((l: any) => l.account.code === code).reduce((a: number, l: any) => a + l.debit - l.credit, 0);
    const sale = fee.find((e: any) => e.source === 'SALES');
    const buy = fee.find((e: any) => e.source === 'PURCHASE');
    expect([sale.branchName, sale.partyName, acc(sale, '136')]).toEqual(['Merkez', 'Kadıköy', 32_520]);
    expect([buy.branchName, buy.partyName, acc(buy, '336')]).toEqual(['Kadıköy', 'Merkez', -32_520]);
    const fr = j.entries.filter((e: any) => e.source === 'FRANCHISE');
    // Şube tarafı: Kadıköy borç, ödeme, ortak gider; Beşiktaş ortak gider. Merkez tarafı aynası (iptal edilen mahsup yok).
    expect(fr.filter((e: any) => e.branchName !== 'Merkez').map((e: any) => e.branchName).sort()).toEqual(['Beşiktaş', 'Kadıköy', 'Kadıköy', 'Kadıköy']);
    expect(fr.filter((e: any) => e.branchName === 'Merkez').map((e: any) => e.partyName).sort()).toEqual(['Beşiktaş', 'Kadıköy', 'Kadıköy', 'Kadıköy']);
    const kadikoyBranchSide = fr.filter((e: any) => e.branchName === 'Kadıköy').reduce((a: number, e: any) => a + acc(e, '336'), 0);
    expect(kadikoyBranchSide).toBe(-(50_000 - 20_000 + 31_000));
    const hqSide = fr.filter((e: any) => e.branchName === 'Merkez').reduce((a: number, e: any) => a + acc(e, '136'), 0);
    expect(hqSide).toBe(50_000 - 20_000 + 31_000 + 30_000);
    expect(j.totals.debit).toBe(j.totals.credit);
    // Yeniden hesap kesilmiş faturayı değiştirmez.
    const again = await api(A).post('/franchise-office/bills/generate').send({ month: M }).expect(200);
    expect(again.body).toMatchObject({ created: 0, refreshed: 1, skippedIssued: 1 });
    const st = await api(A).get(`/franchise-office/branches/${kadikoyId}/statement`).query({ from: '2027-01-01', to: '2027-01-31' }).expect(200);
    const feeLine = st.body.lines.find((l: any) => l.kind === 'FEE_BILL');
    expect(feeLine).toMatchObject({ debit: 32_520, reference: 'MRK-202701-0001' });
    expect(st.body.closing).toBe(61_000 + 32_520);
    await api(A).post(`/franchise-office/entries/${feeLine.id}/void`).send({ reason: 'olmaz' }).expect(400);
    await api(A).post(`/franchise-office/bills/${k.id}/void`).send({ reason: 'Oran yanlış' }).expect(200);
    const st2 = await api(A).get(`/franchise-office/branches/${kadikoyId}/statement`).query({ from: '2027-01-01', to: '2027-01-31' }).expect(200);
    expect(st2.body.closing).toBe(61_000);
    const cancelled = await db.query(`SELECT status, decision_reason FROM ledger_invoices WHERE franchise_fee_bill_id = $1`, [k.id]);
    expect(cancelled.rows.map((r: any) => r.status)).toEqual(['CANCELLED', 'CANCELLED']);
    expect(cancelled.rows[0].decision_reason).toContain('Oran yanlış');
    const j2 = (await api(A).get('/accounting/journal').query({ businessId: A.businessId, from: '2027-01-01', to: '2027-01-31' }).expect(200)).body;
    expect(j2.entries.filter((e: any) => e.documentNo === 'MRK-202701-0001')).toEqual([]);
    // İptalden sonra aynı dönem için yeni taslak açılabilir.
    expect((await api(A).post('/franchise-office/bills/generate').send({ month: M, branchIds: [kadikoyId] }).expect(200)).body.created).toBe(1);
  });

  it('zamanlayıcı önceki ayın taslaklarını kendiliğinden hazırlar, ikinci koşuda yenisini açmaz', async () => {
    const scheduler = app.get(FranchiseOfficeScheduler);
    const drafts = async () => (await db.query(`SELECT source, status::text FROM franchise_fee_bills WHERE account_id = $1 AND period_start = '2027-02-01' ORDER BY id`, [A.accountId])).rows;
    expect(await drafts()).toEqual([]);
    await scheduler.tick(new Date('2027-03-02T06:00:00Z'));
    expect(await drafts()).toEqual([{ source: 'AUTO', status: 'DRAFT' }, { source: 'AUTO', status: 'DRAFT' }]);
    await scheduler.tick(new Date('2027-03-02T07:00:00Z'));
    expect(await drafts()).toHaveLength(2);
  });

  it('franchise günlük raporu: şube satırları, geçen hafta kıyası ve uyarılar', async () => {
    const r = (await api(A).get('/franchise-daily').query({ day: '2027-01-12' }).expect(200)).body;
    expect(r.compareDay).toBe('2027-01-05');
    const by = Object.fromEntries(r.rows.map((x: any) => [x.branch, x]));
    expect(by['Kadıköy']).toMatchObject({ net: 10_000, receipts: 1, prevNet: 10_000, change: 0, alerts: [] });
    expect(by['Beşiktaş']).toMatchObject({ net: 0, receipts: 0, prevNet: 30_000, alerts: ['Satış yok'] });
    // Merkez şubesinin hiç satışı yok: uyarı yok (geçen hafta da satış yoktu) ama satışsız sayılır.
    expect(by['Merkez']).toMatchObject({ net: 0, alerts: [] });
    expect(r.silentCount).toBe(2);
    expect(r.alertCount).toBe(1);
    expect(r.rows[0].branch).toBe('Kadıköy');
    await api(A).get('/franchise-daily').query({ day: '2027-02-30' }).expect(400);
  });

  it('e-posta özetinde franchise bölümü', async () => {
    const res = await api(A)
      .post('/report-subscriptions/preview')
      .send({ name: 'Ağ özeti', sections: ['franchise'], frequency: 'DAILY', sendHour: 8, memberIds: [], emails: ['merkez@example.com'] });
    expect([res.status, res.body.message]).toEqual([200, undefined]);
    expect(res.body.html).toContain('Franchise günlük raporu');
    expect(res.body.text).toContain('Kadıköy');
  });

  it('finans modülü kapalıyken merkez ofis kapalı, franchise günlük raporu açık', async () => {
    await api(A).put('/modules/FINANCE').send({ enabled: false }).expect(200);
    try {
      expect((await api(A).get('/franchise-office/balances').expect(403)).body.message).toContain('modül');
      await api(A).get('/franchise-daily').query({ day: '2027-01-12' }).expect(200);
    } finally {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    }
  });

  it('hesap yalıtımı: başka hesap şubenin carisini ve faturasını göremez', async () => {
    const C = await signup(app, 'Başka Zincir');
    await api(C, C).get(`/franchise-office/branches/${kadikoyId}/statement`).query({ from: '2027-01-01', to: '2027-01-31' }).expect((r) => expect([403, 404]).toContain(r.status));
    const rows = await db.query(`SELECT count(*)::int AS n FROM franchise_fee_bills WHERE account_id = $1`, [A.accountId]);
    expect(rows.rows[0].n).toBeGreaterThan(0);
  });
});
