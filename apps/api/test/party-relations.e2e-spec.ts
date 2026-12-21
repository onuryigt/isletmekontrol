/**
 * Cari ilişkileri (FINANCE modülü): taksitli ödeme planı, ödeme sözü,
 * mutabakat mektubu turları ve fatura itirazı.
 *
 * Modül kapalıyken uçlar çalışmaz; izinsiz personel giremez. Plan taksitleri
 * eşit bölünür, elle düzeltilir, durumları onaylı ödemelerden hesaplanır;
 * sözün durumu söz penceresindeki tahsilatlardan çıkar. Mutabakat turu kesim
 * günündeki bakiyeyi dondurur, PDF ve Excel verir, e-posta göndermez; şube
 * kapsamı eksik kullanıcı tur açamaz. Faturada aynı anda tek açık itiraz
 * olur. Hesaplar arası ayrım ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const binary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

interface Person {
  token: string;
  membershipId: string;
}

describe('cari ilişkileri', () => {
  let app: INestApplication;
  let db: Client;
  let mail: MemoryMailSender;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let bm: Person; // Merkez şube müdürü: fatura girer, yalnız Merkez'i görür
  let staff: Person;
  let supplierId: string;
  let customerId: string;
  let purchaseId: string;
  let purchaseTotal: number;
  let salesId: string;
  let planId: string;
  let roundId: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D20 = istDay(20);
  const D10 = istDay(10);
  const D6 = istDay(6);
  const D5 = istDay(5);
  const D4 = istDay(4);
  const D3 = istDay(3);
  const D2 = istDay(2);
  const D1 = istDay(1);
  const D0 = istDay(0);
  const LATER = istDay(-7);

  async function invite(roleName: string, units: object[], fullName: string): Promise<Person> {
    const roleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('iliski'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const create = async (body: object, p: { token: string } = A) => (await api(p).post('/finance/invoices').send(body).expect(201)).body;
  const approve = async (id: string) => (await api(A).post(`/finance/invoices/${id}/approve`).expect(200)).body;
  const pay = async (amount: number, documentDate: string, branchId = A.branchId) => {
    const doc = await create({ branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate, amount, paymentMethod: 'BANK_TRANSFER' });
    if (doc.status !== 'APPROVED') await approve(doc.id);
    return doc.id as string;
  };
  const collect = async (amount: number, documentDate: string) => {
    const doc = await create({ branchId: A.branchId, kind: 'COLLECTION', partyType: 'CUSTOMER', partyId: customerId, documentDate, amount, paymentMethod: 'BANK_TRANSFER' });
    if (doc.status !== 'APPROVED') await approve(doc.id);
  };
  const plans = async () => (await api(A).get(`/finance/parties/${supplierId}/payment-plans`).expect(200)).body;

  beforeAll(async () => {
    mail = new MemoryMailSender();
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'İlişki Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  // -------------------------------------------------------------------------
  describe('modül ve izinler', () => {
    it('modül kapalıyken uçlar 403 MODULE_DISABLED döner', async () => {
      const fake = '00000000-0000-4000-8000-000000000000';
      for (const res of [
        await api(A).get(`/finance/parties/${fake}/payment-plans`),
        await api(A).get('/finance/payment-promises'),
        await api(A).get('/finance/statement-rounds'),
        await api(A).post('/finance/statement-rounds').send({ businessId: A.businessId, cutoffDate: D0 }),
        await api(A).get('/finance/invoice-disputes'),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'FINANCE' });
      }
    });

    it('modül açılınca kartlar ve belgeler hazırlanır; izinsiz personel giremez', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Toptancı Veli', isSupplier: true, isCustomer: false, email: 'veli@toptanci.example' }).expect(201)).body.id;
      customerId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kurumsal Müşteri', isSupplier: false, isCustomer: true }).expect(201)).body.id;
      const purchase = await create({
        branchId: A.branchId,
        kind: 'PURCHASE',
        partyType: 'SUPPLIER',
        partyId: supplierId,
        documentNo: 'GF-1',
        documentDate: D20,
        lines: [{ productName: 'Un', quantity: 10, unit: 'adet', unitPrice: 9_000, vatRate: 0 }],
      });
      purchaseId = purchase.id;
      purchaseTotal = (await approve(purchaseId)).grandTotal;
      expect(purchaseTotal).toBe(90_000);
      const sales = await create({
        branchId: A.branchId,
        kind: 'SALES',
        partyType: 'CUSTOMER',
        partyId: customerId,
        documentNo: 'SF-1',
        documentDate: D20,
        lines: [{ productName: 'Toplu yemek', quantity: 1, unit: 'adet', unitPrice: 100_000, vatRate: 0 }],
      });
      salesId = sales.id;
      await approve(salesId);

      for (const res of [
        await api(staff).get(`/finance/parties/${supplierId}/payment-plans`),
        await api(staff).get(`/finance/parties/${customerId}/payment-promises`),
        await api(staff).get('/finance/statement-rounds'),
        await api(staff).get(`/finance/invoices/${purchaseId}/disputes`),
      ]) {
        expect(res.status).toBe(403);
      }
    });
  });

  // -------------------------------------------------------------------------
  describe('taksitli ödeme planı', () => {
    it('açık faturadan plan önerir, eşit böler; kuruş artığı son taksite gider', async () => {
      const cand = await api(A).get(`/finance/parties/${supplierId}/payment-plans/candidates`).expect(200);
      expect(cand.body).toMatchObject({ side: 'PAYABLE', balance: purchaseTotal });
      expect(cand.body.invoices).toEqual([expect.objectContaining({ id: purchaseId, open: purchaseTotal })]);

      await api(A).post(`/finance/parties/${supplierId}/payment-plans`).send({ invoiceIds: [purchaseId], count: 3, firstDueDate: D10, interval: 'MONTH', countFrom: D5 }).expect(400);
      const res = await api(bm)
        .post(`/finance/parties/${supplierId}/payment-plans`)
        .send({ invoiceIds: [purchaseId], totalAmount: 90_001, count: 3, firstDueDate: D10, interval: 'MONTH', countFrom: D20, title: 'Un borcu' })
        .expect(201);
      planId = res.body.id;
      expect(res.body).toMatchObject({ side: 'PAYABLE', totalAmount: 90_001, interval: 'MONTH', status: 'ACTIVE', title: 'Un borcu', paidTotal: 0, remaining: 90_001 });
      expect(res.body.installments.map((i: any) => i.amount)).toEqual([30_000, 30_000, 30_001]);
      expect(res.body.installments[0]).toMatchObject({ seq: 1, dueDate: D10, state: 'OVERDUE', stateLabel: 'Gecikti' });
      expect(res.body.installments[1].state).toBe('PENDING');
      expect(res.body).toMatchObject({ overdueCount: 1, overdueAmount: 30_000, statusLabel: 'Gecikmede' });

      const dup = await api(A).post(`/finance/parties/${supplierId}/payment-plans`).send({ count: 2, firstDueDate: D0 }).expect(409);
      expect(dup.body.code).toBe('PLAN_EXISTS');
      const logged = await auditActions('ledger.payment_plan_created');
      expect(logged[0]).toMatchObject({ entityId: planId });
    });

    it('onaylı ödemeler tarih sırasıyla taksitleri kapatır; başlangıçtan önceki ödeme sayılmaz', async () => {
      await pay(5_000, istDay(25)); // plan saymaya başlamadan önce
      await pay(29_900, D6);
      let plan = (await plans()).items[0];
      expect(plan.installments[0]).toMatchObject({ paid: 29_900, remaining: 100, state: 'OVERDUE' });
      // Kadıköy şubesinden yapılan ödeme de aynı işletmede sayılır.
      await pay(100, D3, kadikoyId);
      plan = (await plans()).items[0];
      expect(plan.installments[0]).toMatchObject({ paid: 30_000, remaining: 0, state: 'PAID', stateLabel: 'Ödendi' });
      expect(plan).toMatchObject({ paidTotal: 30_000, overdueCount: 0, statusLabel: 'Sürüyor' });
      expect(plan.next).toMatchObject({ seq: 2 });
    });

    it('taksitler elle düzeltilir: toplam tutmalı; değişiklik işlem kaydına yazılır', async () => {
      const bad = await api(A)
        .put(`/finance/payment-plans/${planId}/installments`)
        .send({ installments: [{ dueDate: D10, amount: 30_000 }, { dueDate: LATER, amount: 50_000 }] })
        .expect(400);
      expect(bad.body.message).toBeDefined();
      const ok = await api(A)
        .put(`/finance/payment-plans/${planId}/installments`)
        .send({ installments: [{ dueDate: D10, amount: 30_000 }, { dueDate: LATER, amount: 60_001 }] })
        .expect(200);
      expect(ok.body).toMatchObject({ interval: 'CUSTOM', intervalLabel: 'Elle düzenlenmiş' });
      expect(ok.body.installments.map((i: any) => [i.seq, i.amount, i.state])).toEqual([
        [1, 30_000, 'PAID'],
        [2, 60_001, 'PENDING'],
      ]);
      const log = (await auditActions('ledger.payment_plan_updated'))[0];
      expect(log.meta.before).toHaveLength(3);
      expect(log.meta.after).toEqual([
        [D10, 30_000],
        [LATER, 60_001],
      ]);
      await api(staff).put(`/finance/payment-plans/${planId}/installments`).send({ installments: [{ dueDate: D10, amount: 90_001 }] }).expect(403);
    });

    it('plan gerekçeyle iptal edilir, silinmez; iptal plan değiştirilemez', async () => {
      await api(A).post(`/finance/payment-plans/${planId}/cancel`).send({ reason: 'x' }).expect(400);
      const res = await api(A).post(`/finance/payment-plans/${planId}/cancel`).send({ reason: 'Tedarikçiyle yeniden anlaşıldı' }).expect(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', statusLabel: 'İptal edildi', cancelReason: 'Tedarikçiyle yeniden anlaşıldı', overdueCount: 0, next: null });
      await api(A).put(`/finance/payment-plans/${planId}/installments`).send({ installments: [{ dueDate: D10, amount: 90_001 }] }).expect(409);
      expect((await plans()).items).toHaveLength(1);
      expect((await auditActions('ledger.payment_plan_cancelled'))[0]).toMatchObject({ entityId: planId });
      // İptalden sonra yeni plan açılabilir.
      await api(A).post(`/finance/parties/${supplierId}/payment-plans`).send({ totalAmount: 10_000, count: 2, firstDueDate: D0, interval: 'WEEK' }).expect(201);
    });
  });

  // -------------------------------------------------------------------------
  describe('ödeme sözü', () => {
    it('durum söz penceresindeki tahsilatlardan çıkar; vadesi geçenler listelenir', async () => {
      const post = (body: object, status = 201) => api(A).post(`/finance/parties/${customerId}/payment-promises`).send(body).expect(status);
      await post({ promiseDate: D10, givenOn: D5, amount: 1_000 }, 400); // söz günü alındığı günden önce
      const broken = (await post({ givenOn: D10, promiseDate: D6, amount: 50_000, promisedBy: 'Muhasebe – Ayşe Hanım' })).body;
      const kept = (await post({ givenOn: D5, promiseDate: D2, amount: 20_000, note: 'Havale' })).body;
      const partial = (await post({ givenOn: D2, promiseDate: D1, amount: 10_000 })).body;
      const pending = (await api(bm).post(`/finance/parties/${customerId}/payment-promises`).send({ promiseDate: LATER, amount: 5_000 }).expect(201)).body;
      expect(pending).toMatchObject({ state: 'PENDING', givenOn: D0, overdue: false, createdByName: 'Müdür Merkez' });
      await collect(20_000, D4); // ikinci sözün penceresinde
      await collect(4_000, D1); // üçüncü sözün penceresinde
      const list = (await api(A).get(`/finance/parties/${customerId}/payment-promises`).expect(200)).body;
      const byId = new Map((list.items as any[]).map((s) => [s.id, s]));
      expect(byId.get(broken.id)).toMatchObject({ state: 'BROKEN', collected: 0, missing: 50_000, overdue: true, promisedBy: 'Muhasebe – Ayşe Hanım' });
      expect(byId.get(kept.id)).toMatchObject({ state: 'KEPT', collected: 20_000, missing: 0, overdue: false });
      expect(byId.get(partial.id)).toMatchObject({ state: 'PARTIAL', collected: 4_000, missing: 6_000, overdue: true });
      expect(byId.get(pending.id)).toMatchObject({ state: 'PENDING' });

      const overdue = (await api(A).get('/finance/payment-promises').expect(200)).body;
      expect((overdue.items as any[]).map((s) => s.id).sort()).toEqual([broken.id, partial.id].sort());
      expect(overdue.items[0].partyName).toBe('Kurumsal Müşteri');
      expect(overdue.totals).toEqual({ count: 2, missing: 56_000 });
      const open = (await api(A).get('/finance/payment-promises').query({ state: 'OPEN' }).expect(200)).body;
      expect(open.items).toHaveLength(3);
    });

    it('söz gerekçeyle iptal edilir; iptal edilen tekrar iptal edilmez', async () => {
      const list = (await api(A).get(`/finance/parties/${customerId}/payment-promises`).expect(200)).body.items as any[];
      const target = list.find((s) => s.state === 'PENDING');
      const res = await api(A).post(`/finance/payment-promises/${target.id}/cancel`).send({ reason: 'Müşteri vazgeçti' }).expect(200);
      expect(res.body).toMatchObject({ state: 'CANCELLED', cancelReason: 'Müşteri vazgeçti' });
      await api(A).post(`/finance/payment-promises/${target.id}/cancel`).send({ reason: 'Yine' }).expect(409);
      await api(staff).post(`/finance/parties/${customerId}/payment-promises`).send({ promiseDate: LATER, amount: 5_000 }).expect(403);
      expect((await auditActions('ledger.payment_promise_cancelled'))[0]).toMatchObject({ entityId: target.id });
    });
  });

  // -------------------------------------------------------------------------
  describe('mutabakat turu', () => {
    it('şube kapsamı eksik kullanıcı tur açamaz ve önizleyemez', async () => {
      const res = await api(bm).post('/finance/statement-rounds').send({ businessId: A.businessId, cutoffDate: D0 }).expect(403);
      expect(res.body.code).toBe('PARTIAL_SCOPE');
      await api(bm).get('/finance/statement-rounds/preview').query({ businessId: A.businessId, cutoffDate: D0 }).expect(403);
      const list = (await api(bm).get('/finance/statement-rounds').expect(200)).body;
      expect(list.businesses).toEqual([expect.objectContaining({ id: A.businessId, fullScope: false, canCreate: false })]);
    });

    it('önizleme kesim günündeki bakiyeleri gösterir; gelecek kesim reddedilir', async () => {
      await api(A).post('/finance/statement-rounds').send({ businessId: A.businessId, cutoffDate: LATER }).expect(400);
      const prev = (await api(A).get('/finance/statement-rounds/preview').query({ businessId: A.businessId, cutoffDate: D0 }).expect(200)).body;
      const sup = (prev.items as any[]).find((i) => i.id === supplierId);
      // 90.000 fatura − (5.000 + 29.900 + 100) ödeme = 55.000 borcumuz
      expect(sup).toMatchObject({ payable: 55_000, receivable: 0, balance: -55_000, hasBalance: true });
      const cus = (prev.items as any[]).find((i) => i.id === customerId);
      expect(cus).toMatchObject({ receivable: 76_000, balance: 76_000 });
      const earlier = (await api(A).get('/finance/statement-rounds/preview').query({ businessId: A.businessId, cutoffDate: D5 }).expect(200)).body;
      expect((earlier.items as any[]).find((i) => i.id === supplierId).payable).toBe(55_100);
    });

    it('tur bakiyeyi dondurur; mektup, e-posta metni ve cevaplar izlenir; e-posta gönderilmez', async () => {
      const mailsBefore = mail.sent.length;
      const res = await api(A).post('/finance/statement-rounds').send({ businessId: A.businessId, cutoffDate: D0, note: 'Yıl sonu mutabakatı' }).expect(201);
      roundId = res.body.id;
      expect(res.body).toMatchObject({ status: 'OPEN', cutoffDate: D0, businessName: 'İlişki Kafe' });
      expect(res.body.letters).toHaveLength(2);
      const sup = (res.body.letters as any[]).find((l) => l.partyId === supplierId);
      expect(sup).toMatchObject({ balance: -55_000, direction: 'CREDIT', response: 'PENDING', partyEmail: 'veli@toptanci.example' });
      expect(sup.reference).toMatch(/^MT-\d{8}-[A-Z0-9]{6}$/);
      expect(sup.mail.subject).toContain('Cari hesap mutabakatı');
      expect(sup.mail.body).toContain('550,00 TL ALACAK'); // kuruş: 55.000 = 550,00 TL; cari bizden alacaklı
      expect(sup.mail.mailto).toMatch(/^mailto:veli@toptanci\.example\?subject=/);
      expect(mail.sent).toHaveLength(mailsBefore); // sistem mektup e-postası göndermez

      // Sonradan gelen ödeme dondurulmuş mektubu değiştirmez.
      await pay(1_000, D0);
      const again = (await api(A).get(`/finance/statement-rounds/${roundId}`).expect(200)).body;
      expect((again.letters as any[]).find((l) => l.partyId === supplierId).balance).toBe(-55_000);

      const cus = (res.body.letters as any[]).find((l) => l.partyId === customerId);
      await api(A).post(`/finance/statement-letters/${sup.id}/sent`).send({ sent: true }).expect(200);
      await api(A).post(`/finance/statement-letters/${sup.id}/response`).send({ response: 'DISAGREED' }).expect(400);
      const dis = await api(A)
        .post(`/finance/statement-letters/${sup.id}/response`)
        .send({ response: 'DISAGREED', reportedBalance: -50_000, note: 'Bir ödemeniz bizde görünmüyor' })
        .expect(200);
      expect(dis.body).toMatchObject({ response: 'DISAGREED', reportedBalance: -50_000, difference: -5_000, responseByName: expect.any(String) });
      // Şube kapsamlı müdür, bütün işletmeyi kapsayan mektubu ne görür ne işler.
      expect((await api(bm).post(`/finance/statement-letters/${sup.id}/response`).send({ response: 'AGREED' }).expect(403)).body.code).toBe('PARTIAL_SCOPE');
      await api(bm).get(`/finance/statement-rounds/${roundId}`).expect(403);
      await api(bm).get(`/finance/statement-letters/${sup.id}/pdf`).expect(403);
      expect((await api(bm).get('/finance/statement-rounds').expect(200)).body.items).toEqual([]);
      const detail = (await api(A).get(`/finance/statement-rounds/${roundId}`).expect(200)).body;
      expect(detail.summary).toMatchObject({ letters: 2, sent: 1, pending: 1, disagreed: 1, differenceTotal: 5_000, differenceCount: 1 });
      expect(cus.response).toBe('PENDING');
      expect((await auditActions('ledger.statement_letter_answered'))[0]).toMatchObject({ entityId: sup.id });
    });

    it('PDF mektup ve Excel dökümü iner; dışa aktarma kaydedilir', async () => {
      const detail = (await api(A).get(`/finance/statement-rounds/${roundId}`).expect(200)).body;
      const letter = detail.letters[0];
      const pdf = await api(A).get(`/finance/statement-letters/${letter.id}/pdf`).buffer(true).parse(binary);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      expect(pdf.headers['content-disposition']).toContain('mutabakat-');
      expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      const xlsx = await api(A).get(`/finance/statement-rounds/${roundId}/export`).query({ format: 'xlsx' }).buffer(true).parse(binary);
      expect(xlsx.status).toBe(200);
      expect(xlsx.headers['content-disposition']).toContain(`mutabakat-${D0}.xlsx`);
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      const csv = await api(A).get(`/finance/statement-rounds/${roundId}/export`).query({ format: 'csv' }).expect(200);
      expect(csv.text).toContain('Toptancı Veli');
      expect((await auditActions('report.exported')).length).toBeGreaterThanOrEqual(3);
    });

    it('tur kapanınca cevapsızlar işaretlenir; ikinci kez kapanmaz', async () => {
      const res = await api(A).post(`/finance/statement-rounds/${roundId}/close`).expect(200);
      expect(res.body).toMatchObject({ status: 'CLOSED' });
      expect(res.body.summary).toMatchObject({ pending: 0, noResponse: 1, disagreed: 1 });
      await api(A).post(`/finance/statement-rounds/${roundId}/close`).expect(409);
      const list = (await api(A).get('/finance/statement-rounds').expect(200)).body;
      expect(list.items[0]).toMatchObject({ id: roundId, status: 'CLOSED' });
      expect(list.businesses).toEqual([expect.objectContaining({ id: A.businessId, fullScope: true, canCreate: true })]);
    });

    it('seçilen carilerle tur açılır; başka işletmenin carisi reddedilir', async () => {
      const res = await api(A).post('/finance/statement-rounds').send({ businessId: A.businessId, cutoffDate: D0, partyIds: [customerId] }).expect(201);
      expect(res.body.letters.map((l: any) => l.partyId)).toEqual([customerId]);
      const other = (await api(B, B).post('/finance/parties').send({ businessId: B.businessId, name: 'Öteki Cari', isSupplier: true }).expect(201)).body.id;
      await api(A).post('/finance/statement-rounds').send({ businessId: A.businessId, cutoffDate: D0, partyIds: [other] }).expect(400);
    });
  });

  // -------------------------------------------------------------------------
  describe('fatura itirazı', () => {
    let disputeId: string;

    it('alış ve satış faturasına itiraz açılır; aynı anda tek açık itiraz olur', async () => {
      const before = (await api(A).get(`/finance/invoices/${purchaseId}/disputes`).expect(200)).body;
      expect(before).toMatchObject({ items: [], open: null, canDispute: true, canResolve: true });
      await api(A).post(`/finance/invoices/${purchaseId}/disputes`).send({ raisedBy: 'US', reason: 'Fazla', amount: purchaseTotal + 1 }).expect(400);
      const res = await api(bm).post(`/finance/invoices/${purchaseId}/disputes`).send({ raisedBy: 'US', reason: 'İki çuval eksik geldi', amount: 18_000 }).expect(201);
      disputeId = res.body.id;
      expect(res.body).toMatchObject({ status: 'OPEN', raisedBy: 'US', amount: 18_000, invoice: expect.objectContaining({ documentNo: 'GF-1', kindLabel: 'Alış faturası' }) });
      const dup = await api(A).post(`/finance/invoices/${purchaseId}/disputes`).send({ raisedBy: 'PARTY', reason: 'Başka' }).expect(409);
      expect(dup.body.code).toBe('DISPUTE_OPEN');
      const whole = await api(A).post(`/finance/invoices/${salesId}/disputes`).send({ raisedBy: 'PARTY', reason: 'Fiyat konuşulandan yüksek' }).expect(201);
      expect(whole.body.amount).toBe(100_000);

      const payment = await pay(500, D0);
      await api(A).post(`/finance/invoices/${payment}/disputes`).send({ raisedBy: 'US', reason: 'Ödemeye itiraz olmaz' }).expect(400);
      // Müdür (FINANCE_MANAGE) sonuçlandırabilir; izinsiz personel göremez de.
      const bmView = (await api(bm).get(`/finance/invoices/${purchaseId}/disputes`).expect(200)).body;
      expect(bmView).toMatchObject({ canDispute: true, canResolve: true, open: expect.objectContaining({ id: disputeId }) });
      await api(staff).post(`/finance/invoice-disputes/${disputeId}/resolve`).send({ outcome: 'ACCEPTED', note: 'Tamam' }).expect(403);
      expect((await auditActions('ledger.invoice_dispute_opened')).map((l) => l.entityId)).toEqual(expect.arrayContaining([purchaseId, salesId]));
    });

    it('carinin itirazları ve itirazlı fatura listesi; kabul iade belgesi hatırlatır', async () => {
      const party = (await api(A).get(`/finance/parties/${supplierId}/invoice-disputes`).expect(200)).body;
      expect(party).toMatchObject({ open: 1, openAmount: 18_000 });
      const list = (await api(A).get('/finance/invoice-disputes').expect(200)).body;
      expect(list.totals).toEqual({ count: 2, amount: 118_000 });
      expect((list.items as any[]).find((d) => d.id === disputeId)).toMatchObject({ partyName: 'Toptancı Veli' });

      await api(A).post(`/finance/invoice-disputes/${disputeId}/resolve`).send({ outcome: 'ACCEPTED', note: 'x' }).expect(400);
      const res = await api(A).post(`/finance/invoice-disputes/${disputeId}/resolve`).send({ outcome: 'ACCEPTED', note: 'Tedarikçi iade faturası kesecek' }).expect(200);
      expect(res.body).toMatchObject({ status: 'ACCEPTED', statusLabel: 'Çözüldü (kabul edildi)', resolutionNote: 'Tedarikçi iade faturası kesecek' });
      expect(res.body.followUp).toContain('iade faturası');
      await api(A).post(`/finance/invoice-disputes/${disputeId}/resolve`).send({ outcome: 'REJECTED', note: 'Yeniden' }).expect(409);
      // Kabul bakiyeyi kendiliğinden değiştirmez.
      const party2 = (await api(A).get(`/finance/parties/${supplierId}`).expect(200)).body;
      expect(party2.payable).toBe(90_000 - 5_000 - 29_900 - 100 - 1_000 - 500);
      // Sonuçlanan faturada yeni itiraz açılabilir.
      await api(A).post(`/finance/invoices/${purchaseId}/disputes`).send({ raisedBy: 'PARTY', reason: 'Karşı taraf da itiraz etti', amount: 1_000 }).expect(201);
      const accepted = (await api(A).get('/finance/invoice-disputes').query({ status: 'ACCEPTED' }).expect(200)).body;
      expect(accepted.items.map((d: any) => d.id)).toEqual([disputeId]);
    });
  });

  // -------------------------------------------------------------------------
  describe('hesaplar arası ayrım', () => {
    it('öteki hesap planları, sözleri, turları ve itirazları göremez', async () => {
      await api(B, B).get(`/finance/parties/${supplierId}/payment-plans`).expect(404);
      await api(B, B).post(`/finance/payment-plans/${planId}/cancel`).send({ reason: 'Başkasının planı' }).expect(404);
      await api(B, B).get(`/finance/statement-rounds/${roundId}`).expect(404);
      await api(B, B).get(`/finance/invoices/${purchaseId}/disputes`).expect(404);
      expect((await api(B, B).get('/finance/statement-rounds').expect(200)).body.items).toEqual([]);
      expect((await api(B, B).get('/finance/invoice-disputes').query({ status: 'ALL' }).expect(200)).body.items).toEqual([]);
      expect((await api(B, B).get('/finance/payment-promises').query({ state: 'ALL' }).expect(200)).body.items).toEqual([]);
    });

    it('satır düzeyi güvenlik açık ve zorunlu', async () => {
      const rows = await db.query(
        `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN
         ('ledger_payment_plans','ledger_payment_plan_installments','ledger_payment_promises','ledger_statement_rounds','ledger_statement_letters','ledger_invoice_disputes')`,
      );
      expect(rows.rows).toHaveLength(6);
      for (const r of rows.rows) expect(r).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    });
  });
});
