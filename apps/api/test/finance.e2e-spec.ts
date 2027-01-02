/**
 * 47. aşama: gider, sabit maliyet ve kasa kapanışı (FINANCE modülü).
 *
 * Modül kapalıyken ve satın alınmamışken uçlar çalışmaz. Giderler, sabit
 * maliyetler (beklenen ödemeler kaç kez üretilirse üretilsin çoğalmaz),
 * diğer ödemeler, elle günlük ciro (kasa verisi varsa sayılmaz), gün sonu
 * kasa kapanışı (taslak, gönder, düzelt, onayla, yeniden aç, sil; kör beyan;
 * bayat veri ve açık gün koruması), eksik gün hatırlatması, gün sonu
 * e-postası, raporlar ve dışa aktarma. Şube kapsamı ve hesaplar arası ayrım
 * ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { Client } from 'pg';
import request from 'supertest';

import { FakePaymentProvider } from '../src/billing/payment-provider';
import { CountsService } from '../src/counts/counts.service';
import { ClosingsService } from '../src/finance/closings.service';
import { RecurringCostsService } from '../src/finance/recurring.service';
import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniqueVkn } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

interface Person {
  token: string;
  membershipId: string;
}

describe('gider ve kasa', () => {
  let app: INestApplication;
  let mail: MemoryMailSender;
  let db: Client;
  let uploadDir: string;
  let closings: ClosingsService;
  let recurring: RecurringCostsService;
  let A: SignedUp;
  let B: SignedUp;
  let merkezName: string;
  let kadikoyId: string;
  let bm: Person; // Merkez şube müdürü
  let kmgr: Person; // Kadıköy şube müdürü
  let sl: Person; // Merkez vardiya sorumlusu
  let staff: Person; // Merkez personeli
  let cat: Record<string, string>;
  let line: Record<string, string>;
  let getirLineId: string;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D3 = istDay(3);
  const D2 = istDay(2);
  const D1 = istDay(1);
  const D0 = istDay(0);
  const range = (from: string, to = from) => ({ from, to });

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('finans'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function pushSales(branchId: string, sales: object[]) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${++saleNo}`, kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `f${++saleNo}`, ...s })) })
      .expect(200);
  }

  const auditActions = async (action: string) => (await api(A).get('/account/audit-logs').query({ action, limit: 100 }).expect(200)).body.items as any[];
  const notes = async (p: { token: string }, kind: string) =>
    ((await api(p).get('/notifications?limit=100').expect(200)).body.items as any[]).filter((n) => n.kind === kind);
  /** Kasa kaynaklarının son veri anını ayarlar (bayat veri senaryosu için). */
  const setLastData = (sqlExpr: string) => db.query(`UPDATE sales_sources SET last_data_at = ${sqlExpr} WHERE account_id = $1`, [A.accountId]);

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'finans-belge-'));
    process.env.UPLOAD_DIR = uploadDir;
    mail = new MemoryMailSender();
    app = await createTestApp({ mail });
    closings = app.get(ClosingsService);
    recurring = app.get(RecurringCostsService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Finans Kafe');
    B = await signup(app, 'Başka Kafe');
    const branches = await api(A).get('/branches').expect(200);
    merkezName = branches.body.find((b: any) => b.id === A.branchId).name;
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    sl = await invite('Vardiya Sorumlusu', [{ branchId: A.branchId }], 'Sorumlu Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Personel');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  describe('modül', () => {
    it('varsayılan kapalıdır: uçlar 403 MODULE_DISABLED döner, zamanlanmış iş hesabı atlar', async () => {
      const me = await api(A).get('/me/access').expect(200);
      expect(me.body.modules.FINANCE).toBe(false);
      const q = { branchId: A.branchId, businessDate: D1 };
      for (const res of [
        await api(A).get('/finance/expenses'),
        await api(A).get('/finance/closings'),
        await api(A).get('/finance/closings/form').query(q),
        await api(A).post('/finance/categories').send({ businessId: A.businessId, name: 'Deneme' }),
        await api(A).get('/finance/reports/daily'),
        await api(sl).put('/finance/closings').send({ ...q, openingFloat: 0, countedCash: 0, carryOver: 0, lines: [] }),
        await api(bm).post('/finance/expenses').send({ ...q, categoryId: A.businessId, amount: 100, paymentMethod: 'CASH' }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'FINANCE' });
      }
      // İzni hiç olmayan personel: modülden bağımsız 403.
      const none = await api(staff).get('/finance/expenses').expect(403);
      expect(none.body.code).toBeUndefined();
      expect(await closings.runReminders()).toEqual([]);
      const rows = await db.query(`SELECT count(*)::int AS n FROM expense_categories WHERE account_id = $1`, [A.accountId]);
      expect(rows.rows[0].n).toBe(0);
    });

    it('denemede açılır; modül listesinde adı ve şube başı ücretiyle görünür', async () => {
      await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const me = await api(A).get('/me/access').expect(200);
      expect(me.body.modules.FINANCE).toBe(true);
      const list = await api(A).get('/modules').expect(200);
      expect(list.body.find((m: any) => m.key === 'FINANCE')).toMatchObject({ label: 'Gider ve kasa', enabled: true, defaultEnabled: false, monthlyPerBranchKurus: 34_000 });
      const plans = await request(app.getHttpServer()).get('/billing/plans').expect(200);
      expect(plans.body.modules.find((m: any) => m.key === 'FINANCE')).toMatchObject({ monthlyPerBranchKurus: 34_000, requires: [] });
      await api(A).get('/finance/expenses').expect(200);
    });

    it('izinler rollere dağılmıştır: personel giremez, vardiya sorumlusu yalnızca kapanış girer', async () => {
      await api(staff).get('/finance/closings').expect(403);
      await api(staff).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: D1 }).expect(403);
      await api(sl).get('/finance/expenses').expect(403);
      await api(sl).get('/finance/reports/daily').expect(403);
      await api(sl).get('/finance/recurring-costs').expect(403);
      await api(sl).get('/finance/other-payments').expect(403);
      await api(sl).get('/finance/manual-revenue').expect(403);
      const list = await api(sl).get('/finance/closings').expect(200);
      expect(list.body.branches).toEqual([expect.objectContaining({ id: A.branchId, canSubmit: true, canEdit: false, canApprove: false, canDelete: false, seesSystem: false })]);
      const mine = await api(bm).get('/finance/closings').expect(200);
      expect(mine.body.branches).toEqual([expect.objectContaining({ id: A.branchId, canSubmit: true, canEdit: true, canApprove: false, canDelete: false, seesSystem: true })]);
    });
  });

  // -------------------------------------------------------------------------
  describe('satın alınmamış modül', () => {
    let paidApp: INestApplication;
    afterAll(() => paidApp?.close());

    it('ücretli abonelikte satın alınmadıysa açılamaz (402) ve uçlar çalışmaz', async () => {
      paidApp = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
      const u = await signup(paidApp, 'Abone Finans', undefined, { salesModule: false });
      const pa = () => as(paidApp, u.token, u.accountId);
      await pa()
        .put('/billing/profile')
        .send({ partyType: 'CORPORATE', name: 'Finans Gıda Ltd. Şti.', taxOffice: 'Konak', address: 'Örnek Mah. Deneme Sok. No: 1', city: 'İzmir', email: 'fatura@ornek.test', taxId: uniqueVkn() })
        .expect(200);
      // Denemede açık ve çalışıyor.
      await pa().put('/modules/FINANCE').send({ enabled: true }).expect(200);
      await pa().get('/finance/expenses').expect(200);
      // Yalnızca satış modülüyle abone olunca gider ve kasa durur.
      await pa().post('/billing/checkout').send({ branches: 1, period: 'MONTHLY', modules: ['SALES'] }).expect(200);
      const off = await pa().get('/finance/expenses');
      expect(off.status).toBe(403);
      expect(off.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'FINANCE' });
      await pa().put('/modules/FINANCE').send({ enabled: false }).expect(200);
      const res = await pa().put('/modules/FINANCE').send({ enabled: true }).expect(402);
      expect(res.body).toMatchObject({ code: 'MODULE_NOT_PURCHASED', module: 'FINANCE' });
      // Satın alınınca farkı çekilir ve açılır: 340 TL + KDV.
      const add = await pa().post('/billing/modules').send({ modules: ['SALES', 'FINANCE'] }).expect(200);
      expect(add.body).toMatchObject({ status: 'UPDATED', added: ['FINANCE'] });
      expect(add.body.chargedKurus).toBe(34_000 * 1.2);
      await pa().get('/finance/expenses').expect(200);
    });
  });

  // -------------------------------------------------------------------------
  describe('kategoriler ve ödeme kalemleri', () => {
    it('hazır kategoriler bir kez oluşur; eklenir, yeniden adlandırılır, arşivlenir', async () => {
      const first = await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200);
      expect(first.body.canManage).toBe(true);
      expect(first.body.items).toHaveLength(12);
      expect(first.body.items.every((c: any) => c.builtIn)).toBe(true);
      const again = await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200);
      expect(again.body.items.map((c: any) => c.id)).toEqual(first.body.items.map((c: any) => c.id));
      cat = Object.fromEntries(first.body.items.map((c: any) => [c.name, c.id]));
      expect(Object.keys(cat)).toEqual(expect.arrayContaining(['Malzeme ve hammadde', 'Kira', 'Diğer']));

      const made = await api(A).post('/finance/categories').send({ businessId: A.businessId, name: '  Bahşiş   havuzu ' }).expect(201);
      expect(made.body).toMatchObject({ name: 'Bahşiş havuzu', builtIn: false });
      await api(A).post('/finance/categories').send({ businessId: A.businessId, name: 'bahşiş havuzu' }).expect(409);
      const renamed = await api(A).patch(`/finance/categories/${made.body.id}`).send({ name: 'Bahşiş' }).expect(200);
      expect(renamed.body.name).toBe('Bahşiş');
      await api(A).post(`/finance/categories/${made.body.id}/archive`).expect(200);
      const visible = await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200);
      expect(visible.body.items).toHaveLength(12);
      const all = await api(A).get('/finance/categories').query({ businessId: A.businessId, includeArchived: true }).expect(200);
      expect(all.body.items).toHaveLength(13);
      // Arşivlenmiş kategoriye gider yazılmaz.
      await api(A)
        .post('/finance/expenses')
        .send({ branchId: A.branchId, categoryId: made.body.id, businessDate: D3, amount: 100, paymentMethod: 'CASH' })
        .expect(400);
      await api(A).post(`/finance/categories/${made.body.id}/restore`).expect(200);
      cat['Bahşiş'] = made.body.id;
    });

    it('hazır ödeme kalemleri gelir; nakit tektir, kasa ödeme adı bir kaleme bağlanır', async () => {
      const res = await api(A).get('/finance/payment-lines').query({ businessId: A.businessId }).expect(200);
      expect(res.body.items.map((l: any) => l.kind)).toEqual(['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'TRANSFER']);
      line = Object.fromEntries(res.body.items.map((l: any) => [l.kind, l.id]));
      await api(A).post('/finance/payment-lines').send({ businessId: A.businessId, name: 'İkinci nakit', kind: 'CASH' }).expect(400);
      const archive = await api(A).post(`/finance/payment-lines/${line.CASH}/archive`);
      expect(archive.status).toBe(400);
      const getir = await api(A).post('/finance/payment-lines').send({ businessId: A.businessId, name: 'Getir', kind: 'ONLINE', labelMatch: [' getir ', 'Getir'] }).expect(201);
      expect(getir.body).toMatchObject({ name: 'Getir', kind: 'ONLINE', builtIn: false });
      expect(getir.body.labelMatch).toHaveLength(1);
      getirLineId = getir.body.id;
      // Aynı ödeme adı ikinci bir kaleme bağlanamaz.
      await api(A).post('/finance/payment-lines').send({ businessId: A.businessId, name: 'Getir 2', kind: 'ONLINE', labelMatch: ['GETİR'] }).expect(409);
    });

    it('şube müdürü kategorileri görür ama işletme geneli ayarı değiştiremez', async () => {
      const res = await api(bm).get('/finance/categories').query({ businessId: A.businessId }).expect(200);
      expect(res.body.canManage).toBe(false);
      await api(bm).post('/finance/categories').send({ businessId: A.businessId, name: 'Şube kategorisi' }).expect(403);
      await api(bm).post('/finance/payment-lines').send({ businessId: A.businessId, name: 'Şube kalemi', kind: 'OTHER' }).expect(403);
      await api(sl).post('/finance/categories').send({ businessId: A.businessId, name: 'x' }).expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('giderler', () => {
    let e1: string; // Merkez, kasadan, D3
    let e2: string; // Merkez, havale, D3
    let e3: string; // Kadıköy, kart, D3

    it('gider girilir; tutar, tarih ve kategori doğrulanır', async () => {
      const base = { branchId: A.branchId, categoryId: cat['Malzeme ve hammadde'], businessDate: D3 };
      const r1 = await api(A).post('/finance/expenses').send({ ...base, amount: 5_000, paymentMethod: 'CASH_REGISTER', description: ' Pazar alışverişi ' }).expect(201);
      expect(r1.body).toMatchObject({ amount: 5_000, paymentMethod: 'CASH_REGISTER', source: 'MANUAL', description: 'Pazar alışverişi', businessDate: D3, branchName: merkezName, canManage: true });
      e1 = r1.body.id;
      const r2 = await api(A)
        .post('/finance/expenses')
        .send({ ...base, categoryId: cat.Kira, amount: 20_000, paymentMethod: 'BANK_TRANSFER', supplierName: 'Toptancı A' })
        .expect(201);
      e2 = r2.body.id;
      const r3 = await api(A).post('/finance/expenses').send({ ...base, branchId: kadikoyId, amount: 7_000, paymentMethod: 'CARD' }).expect(201);
      e3 = r3.body.id;

      await api(A).post('/finance/expenses').send({ ...base, amount: 0, paymentMethod: 'CASH' }).expect(400);
      await api(A).post('/finance/expenses').send({ ...base, amount: 12.5, paymentMethod: 'CASH' }).expect(400);
      await api(A).post('/finance/expenses').send({ ...base, amount: 100, paymentMethod: 'ÇEK' }).expect(400);
      await api(A).post('/finance/expenses').send({ ...base, businessDate: istDay(-2), amount: 100, paymentMethod: 'CASH' }).expect(400);
      await api(A).post('/finance/expenses').send({ ...base, categoryId: A.branchId, amount: 100, paymentMethod: 'CASH' }).expect(400);
    });

    it('liste süzülür; toplamlar, kategori ve ödeme türü dağılımı gelir', async () => {
      const res = await api(A).get('/finance/expenses').query(range(D3)).expect(200);
      expect(res.body.total).toEqual({ amount: 32_000, count: 3 });
      expect(res.body.byCategory.map((c: any) => [c.name, c.amount])).toEqual([
        ['Kira', 20_000],
        ['Malzeme ve hammadde', 12_000],
      ]);
      expect(res.body.byMethod.map((m: any) => [m.method, m.amount])).toEqual([
        ['BANK_TRANSFER', 20_000],
        ['CARD', 7_000],
        ['CASH_REGISTER', 5_000],
      ]);
      // Ciro yokken oran hesaplanmaz.
      expect(res.body.revenue).toEqual({ net: 0, ratioPct: null });
      const filtered = await api(A).get('/finance/expenses').query({ ...range(D3), q: 'toptancı' }).expect(200);
      expect(filtered.body.items.map((e: any) => e.id)).toEqual([e2]);
      const byBranch = await api(A).get('/finance/expenses').query({ ...range(D3), branchId: kadikoyId }).expect(200);
      expect(byBranch.body.total.amount).toBe(7_000);
      await api(A).get('/finance/expenses').query({ from: D1, to: D3 }).expect(400);
    });

    it('şube müdürü yalnızca kendi şubesini görür ve yönetir', async () => {
      const res = await api(bm).get('/finance/expenses').query(range(D3)).expect(200);
      expect(res.body.items.map((e: any) => e.id).sort()).toEqual([e1, e2].sort());
      expect(res.body.total.amount).toBe(25_000);
      await api(bm).get('/finance/expenses').query({ ...range(D3), branchId: kadikoyId }).expect(403);
      await api(bm)
        .post('/finance/expenses')
        .send({ branchId: kadikoyId, categoryId: cat.Kira, businessDate: D3, amount: 100, paymentMethod: 'CASH' })
        .expect(403);
      await api(bm).patch(`/finance/expenses/${e3}`).send({ amount: 1 }).expect(403);
      await api(bm).delete(`/finance/expenses/${e3}`).expect(403);
      const own = await api(bm).patch(`/finance/expenses/${e2}`).send({ amount: 21_000 }).expect(200);
      expect(own.body).toMatchObject({ amount: 21_000, updatedByName: 'Müdür Merkez' });
    });

    it('düzeltme ve silme işlem kaydına yazılır; silinen gider listeden düşer', async () => {
      const tmp = await api(A)
        .post('/finance/expenses')
        .send({ branchId: kadikoyId, categoryId: cat['Diğer'], businessDate: D3, amount: 900, paymentMethod: 'CASH' })
        .expect(201);
      await api(A).delete(`/finance/expenses/${tmp.body.id}`).expect(204);
      await api(A).delete(`/finance/expenses/${tmp.body.id}`).expect(404);
      await api(A).patch(`/finance/expenses/${tmp.body.id}`).send({ amount: 5 }).expect(404);
      const list = await api(A).get('/finance/expenses').query(range(D3)).expect(200);
      expect(list.body.total).toEqual({ amount: 33_000, count: 3 });
      const updated = await auditActions('finance.expense_updated');
      expect(updated[0].meta).toMatchObject({ before: { amount: 20_000 }, after: { amount: 21_000 } });
      const deleted = await auditActions('finance.expense_deleted');
      expect(deleted).toHaveLength(1);
      expect((await auditActions('finance.expense_created')).length).toBe(4);
    });

    it('vardiya sorumlusu yalnızca kasadan ödenen gideri, en çok iki gün geriye yazar', async () => {
      const base = { branchId: A.branchId, categoryId: cat['Diğer'], amount: 2_000 };
      await api(sl).post('/finance/expenses').send({ ...base, businessDate: D1, paymentMethod: 'BANK_TRANSFER' }).expect(403);
      await api(sl).post('/finance/expenses').send({ ...base, businessDate: D3, paymentMethod: 'CASH_REGISTER' }).expect(403);
      await api(sl).post('/finance/expenses').send({ ...base, branchId: kadikoyId, businessDate: D1, paymentMethod: 'CASH_REGISTER' }).expect(403);
      const ok = await api(sl).post('/finance/expenses').send({ ...base, businessDate: D1, paymentMethod: 'CASH_REGISTER', description: 'Ekmek' }).expect(201);
      expect(ok.body).toMatchObject({ source: 'CLOSING', canManage: false, createdByName: 'Sorumlu Merkez' });
      // Kendi eklediğinin tutarını düzeltir; ödeme şeklini ya da günü değiştiremez, başkasının giderine dokunamaz.
      await api(sl).patch(`/finance/expenses/${ok.body.id}`).send({ amount: 2_500 }).expect(200);
      await api(sl).patch(`/finance/expenses/${ok.body.id}`).send({ amount: 2_000 }).expect(200);
      await api(sl).patch(`/finance/expenses/${ok.body.id}`).send({ paymentMethod: 'CARD' }).expect(403);
      await api(sl).patch(`/finance/expenses/${e1}`).send({ amount: 1 }).expect(403);
      await api(sl).delete(`/finance/expenses/${e1}`).expect(403);
      await api(staff).post('/finance/expenses').send({ ...base, businessDate: D1, paymentMethod: 'CASH_REGISTER' }).expect(403);
    });

    it('fiş görseli ya da PDF eklenir, görüntülenir, silinir; başka türde dosya reddedilir', async () => {
      const up = await api(A).post(`/finance/documents/EXPENSE/${e2}`).attach('file', PNG, 'fis.png').expect(201);
      expect(up.body).toMatchObject({ mimeType: 'image/png' });
      const pdf = await api(bm).post(`/finance/documents/EXPENSE/${e2}`).attach('file', Buffer.from('%PDF-1.4 deneme'), 'fatura.pdf').expect(201);
      expect(pdf.body.mimeType).toBe('application/pdf');
      await api(A).post(`/finance/documents/EXPENSE/${e2}`).attach('file', Buffer.from('merhaba dünya'), 'not.txt').expect(400);
      await api(A).post(`/finance/documents/EXPENSE/${e2}`).expect(400);
      await api(sl).post(`/finance/documents/EXPENSE/${e2}`).attach('file', PNG, 'fis.png').expect(403);
      expect(existsSync(join(uploadDir, A.accountId, 'finance', e2, `${up.body.id}.png`))).toBe(true);

      const list = await api(A).get('/finance/expenses').query({ ...range(D3), q: 'Toptancı' }).expect(200);
      expect(list.body.items[0].documents).toHaveLength(2);
      const file = await api(bm).get(`/finance/documents/${up.body.id}`).expect(200);
      expect(file.headers['content-type']).toBe('image/png');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      await api(kmgr).get(`/finance/documents/${up.body.id}`).expect(403);
      await api(B, B).get(`/finance/documents/${up.body.id}`).expect(403);

      await api(A).delete(`/finance/documents/${pdf.body.id}`).expect(204);
      await api(A).get(`/finance/documents/${pdf.body.id}`).expect(404);
      expect(existsSync(join(uploadDir, A.accountId, 'finance', e2, `${pdf.body.id}.pdf`))).toBe(false);
    });

    it('CSV ve Excel olarak dışa aktarılır; dışa aktarma işlem kaydına yazılır', async () => {
      const csv = await api(A).get('/finance/expenses/export').query({ ...range(D3), format: 'csv' }).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toContain(`giderler-${D3}_${D3}.csv`);
      expect(csv.text).toContain('Toptancı A');
      expect(csv.text).toContain('Tutar (TL)');
      expect(csv.text.trim().split('\n')).toHaveLength(4);
      const xlsx = await api(A).get('/finance/expenses/export').query({ ...range(D3), format: 'xlsx' }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(xlsx.status).toBe(200);
      expect((xlsx.body as Buffer).subarray(0, 2).toString('ascii')).toBe('PK');
      const logs = await auditActions('report.exported');
      expect(logs.filter((l) => l.entityId === 'finance-expenses')).toHaveLength(2);
      await api(sl).get('/finance/expenses/export').query(range(D3)).expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('sabit maliyetler', () => {
    let ekmekId: string;
    let occ: any[];

    const occurrences = async (p: { token: string } = A, q: object = {}) => (await api(p).get('/finance/recurring-costs/occurrences').query({ from: D3, to: istDay(-60), ...q }).expect(200)).body;

    it('takvim kuralları doğrulanır', async () => {
      const base = { branchId: A.branchId, categoryId: cat.Kira, name: 'Kira', amount: 100_000 };
      await api(A).post('/finance/recurring-costs').send({ ...base, schedule: 'MONTHLY' }).expect(400);
      await api(A).post('/finance/recurring-costs').send({ ...base, schedule: 'MONTHLY', monthDays: [0] }).expect(400);
      await api(A).post('/finance/recurring-costs').send({ ...base, schedule: 'YEARLY' }).expect(400);
      await api(A).post('/finance/recurring-costs').send({ ...base, schedule: 'YEARLY', yearDates: [{ month: 2, day: 30 }] }).expect(400);
      await api(A).post('/finance/recurring-costs').send({ ...base, schedule: 'DAILY', startDate: D1, endDate: D3 }).expect(400);
      await api(A).post('/finance/recurring-costs').send({ ...base, schedule: 'HAFTALIK' }).expect(400);
    });

    it('günlük sabit maliyet beklenen ödemelerini üretir; geçmiş günler gecikmiş görünür', async () => {
      const res = await api(A)
        .post('/finance/recurring-costs')
        .send({ branchId: A.branchId, categoryId: cat['Malzeme ve hammadde'], name: 'Ekmek', supplierName: 'Fırın', amount: 1_500, schedule: 'DAILY', startDate: D3 })
        .expect(201);
      expect(res.body).toMatchObject({ name: 'Ekmek', schedule: 'DAILY', scheduleText: 'Günlük', amountType: 'FIXED', paymentMethod: 'BANK_TRANSFER', nextDue: D3 });
      ekmekId = res.body.id;
      const cal = await occurrences();
      // D3'ten bugün + 45 güne: 49 gün.
      expect(cal.items).toHaveLength(49);
      expect(cal.items.filter((o: any) => o.overdue).map((o: any) => o.dueDate)).toEqual([D3, D2, D1]);
      expect(cal.totals).toMatchObject({ overdue: 4_500, overdueCount: 3, pending: 49 * 1_500, paid: 0 });
      occ = cal.items;
    });

    it('üretim kaç kez çalışırsa çalışsın çoğalmaz; gün ilerleyince yalnızca eksik günler eklenir', async () => {
      // Üretim bütün hesapları dolaşır; aynı veritabanındaki başka testlerin maliyeti sayılmasın.
      const mine = async () => (await db.query('SELECT count(*)::int AS n FROM recurring_cost_occurrences WHERE account_id = (SELECT account_id FROM recurring_costs WHERE id = $1)', [ekmekId])).rows[0].n as number;
      const before = await mine();
      await recurring.generateAll();
      await recurring.generateAll();
      expect(await mine()).toBe(before);
      expect((await occurrences()).items).toHaveLength(49);
      // Takvimi açmak da üretim yapar ama çoğaltmaz.
      await occurrences();
      await occurrences(bm);
      const real = recurring.now;
      recurring.now = () => new Date(Date.now() + 5 * DAY);
      try {
        const first = await recurring.generateAll();
        expect(await mine()).toBe(before + 5);
        expect(first.accounts).toBeGreaterThanOrEqual(1);
        await recurring.generateAll();
        expect(await mine()).toBe(before + 5);
      } finally {
        recurring.now = real;
      }
      const n = await db.query(`SELECT count(*)::int AS n, count(DISTINCT due_date)::int AS d FROM recurring_cost_occurrences WHERE recurring_cost_id = $1`, [ekmekId]);
      expect(n.rows[0]).toEqual({ n: 54, d: 54 });
    });

    it('ödendi işaretlenince gider oluşur; geri alınınca gider silinir; atlanabilir', async () => {
      const d3 = occ.find((o) => o.dueDate === D3);
      const d2 = occ.find((o) => o.dueDate === D2);
      const paid = await api(A).post(`/finance/recurring-costs/occurrences/${d3.id}/pay`).send({ amount: 1_600 }).expect(200);
      expect(paid.body).toMatchObject({ status: 'PAID', overdue: false, decidedByName: expect.any(String) });
      const firstExpense = paid.body.expenseId;
      const list = await api(A).get('/finance/expenses').query({ ...range(D3), source: 'RECURRING' }).expect(200);
      expect(list.body.items).toEqual([
        expect.objectContaining({ id: firstExpense, amount: 1_600, source: 'RECURRING', description: 'Ekmek', supplierName: 'Fırın', businessDate: D3, recurring: expect.objectContaining({ name: 'Ekmek' }) }),
      ]);
      await api(A).post(`/finance/recurring-costs/occurrences/${d3.id}/pay`).send({}).expect(409);
      // Ödemeden oluşan gider gider listesinden silinemez.
      await api(A).delete(`/finance/expenses/${firstExpense}`).expect(409);

      const reset = await api(A).post(`/finance/recurring-costs/occurrences/${d3.id}/reset`).expect(200);
      expect(reset.body).toMatchObject({ status: 'PENDING', expenseId: null, overdue: true });
      expect((await api(A).get('/finance/expenses').query({ ...range(D3), source: 'RECURRING' }).expect(200)).body.items).toEqual([]);
      await api(A).post(`/finance/recurring-costs/occurrences/${d3.id}/reset`).expect(409);
      await api(A).post(`/finance/recurring-costs/occurrences/${d3.id}/pay`).send({ amount: 1_600, paidDate: istDay(-1) }).expect(400);
      // Aynı anda gelen iki "ödendi" isteğinden biri yazılır; ikinci gider oluşmaz.
      const both = await Promise.all([1, 2, 3].map(() => api(A).post(`/finance/recurring-costs/occurrences/${d3.id}/pay`).send({ amount: 1_600 })));
      expect(both.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect((await api(A).get('/finance/expenses').query({ ...range(D3), source: 'RECURRING' }).expect(200)).body.items).toHaveLength(1);

      const skipped = await api(bm).post(`/finance/recurring-costs/occurrences/${d2.id}/skip`).send({ note: 'Fırın kapalıydı' }).expect(200);
      expect(skipped.body).toMatchObject({ status: 'SKIPPED', note: 'Fırın kapalıydı', overdue: false });
      await api(A).post(`/finance/recurring-costs/occurrences/${d2.id}/skip`).send({}).expect(409);
      const cal = await occurrences();
      expect(cal.totals).toMatchObject({ overdueCount: 1, overdue: 1_500, paid: 1_500 });
      expect((await auditActions('finance.recurring_paid')).length).toBe(2);
      expect((await auditActions('finance.recurring_reset')).length).toBe(1);
    });

    it('tanım değişince ileri tarihli bekleyenler yeniden üretilir, geçmiş kayıtlar korunur', async () => {
      const upd = await api(A).patch(`/finance/recurring-costs/${ekmekId}`).send({ amount: 1_800 }).expect(200);
      expect(upd.body.amount).toBe(1_800);
      const cal = await occurrences();
      const by = Object.fromEntries(cal.items.map((o: any) => [o.dueDate, o]));
      expect(by[D3]).toMatchObject({ status: 'PAID', amount: 1_500 });
      expect(by[D2]).toMatchObject({ status: 'SKIPPED' });
      expect(by[D1]).toMatchObject({ status: 'PENDING', amount: 1_500 });
      expect(by[D0]).toMatchObject({ status: 'PENDING', amount: 1_800 });
      expect(cal.items.filter((o: any) => o.dueDate >= D0).every((o: any) => o.amount === 1_800)).toBe(true);
      // Bugünden ufka: 46 gün; öncesindeki üç gün yerinde.
      expect(cal.items).toHaveLength(49);
    });

    it('aylık ve yıllık takvimler; arşivlenince ileri tarihli bekleyenler kalkar', async () => {
      const monthly = await api(bm)
        .post('/finance/recurring-costs')
        .send({ branchId: A.branchId, categoryId: cat['İnternet ve telefon'], name: 'İnternet', amount: 90_000, schedule: 'MONTHLY', monthDays: [31, 31], amountType: 'VARIABLE' })
        .expect(201);
      expect(monthly.body).toMatchObject({ monthDays: [31], scheduleText: expect.stringContaining('31'), amountTypeLabel: 'Değişken', canManage: true });
      // Ayın 31'i olmayan ayda ayın son günü: 45 günlük ufukta en az bir ay sonu vardır.
      const cal = await occurrences(A, { status: 'PENDING' });
      const net = cal.items.filter((o: any) => o.costId === monthly.body.id);
      expect(net.length).toBeGreaterThanOrEqual(1);
      for (const o of net) {
        const next = new Date(new Date(`${o.dueDate}T00:00:00Z`).getTime() + DAY);
        expect(next.getUTCDate()).toBe(1);
      }
      const yearly = await api(A)
        .post('/finance/recurring-costs')
        .send({ branchId: kadikoyId, categoryId: cat['Vergi ve harç'], name: 'Yıllık harç', amount: 500_000, schedule: 'YEARLY', yearDates: [{ month: 1, day: 15 }, { month: 7, day: 15 }] })
        .expect(201);
      expect(yearly.body.yearDates).toHaveLength(2);
      await api(bm).patch(`/finance/recurring-costs/${yearly.body.id}`).send({ amount: 1 }).expect(403);
      await api(bm).post('/finance/recurring-costs').send({ branchId: kadikoyId, categoryId: cat.Kira, name: 'Kira', amount: 1, schedule: 'DAILY' }).expect(403);

      const list = await api(A).get('/finance/recurring-costs').expect(200);
      expect(list.body.items.map((c: any) => c.name)).toEqual(['Ekmek', 'İnternet', 'Yıllık harç']);
      // Aylık karşılık: 1.800 × 30 + 90.000 + 500.000 × 2 / 12.
      expect(list.body.monthlyEstimate).toBe(54_000 + 90_000 + Math.round(1_000_000 / 12));
      expect((await api(bm).get('/finance/recurring-costs').expect(200)).body.items.map((c: any) => c.name)).toEqual(['Ekmek', 'İnternet']);

      await api(A).post(`/finance/recurring-costs/${monthly.body.id}/archive`).expect(200);
      expect((await occurrences(A, { status: 'PENDING' })).items.filter((o: any) => o.costId === monthly.body.id)).toEqual([]);
      await api(A).patch(`/finance/recurring-costs/${monthly.body.id}`).send({ amount: 5 }).expect(400);
      expect((await api(A).get('/finance/recurring-costs').expect(200)).body.items.map((c: any) => c.name)).toEqual(['Ekmek', 'Yıllık harç']);
      const restored = await api(A).post(`/finance/recurring-costs/${monthly.body.id}/restore`).expect(200);
      expect(restored.body.nextDue).not.toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  describe('diğer ödemeler ve tahsilatlar', () => {
    let payId: string;
    let collectId: string;

    it('kayıt onay bekler; onay yetkisi olmayan karar veremez', async () => {
      const base = { branchId: A.branchId, businessDate: D3, paymentMethod: 'BANK_TRANSFER' };
      const p = await api(bm).post('/finance/other-payments').send({ ...base, direction: 'PAYMENT', amount: 30_000, description: 'Eski borç', counterparty: 'Tedarikçi B' }).expect(201);
      expect(p.body).toMatchObject({ status: 'PENDING', statusLabel: 'Onay bekliyor', direction: 'PAYMENT', canApprove: false });
      payId = p.body.id;
      const c = await api(A).post('/finance/other-payments').send({ ...base, direction: 'COLLECTION', amount: 10_000, description: 'Depozito iadesi' }).expect(201);
      collectId = c.body.id;
      await api(A).post('/finance/other-payments').send({ ...base, direction: 'PAYMENT', amount: 100 }).expect(400);
      await api(bm).post(`/finance/other-payments/${payId}/approve`).expect(403);
      await api(bm).post('/finance/other-payments').send({ ...base, branchId: kadikoyId, direction: 'PAYMENT', amount: 1, description: 'x' }).expect(403);
      const list = await api(A).get('/finance/other-payments').query(range(D3)).expect(200);
      expect(list.body.totals).toEqual({ payments: 0, collections: 0, pending: 40_000, pendingCount: 2 });
    });

    it('onaylanır, reddedilir, karar geri alınır; onaylı kayıt değişmez', async () => {
      const ok = await api(A).post(`/finance/other-payments/${payId}/approve`).expect(200);
      expect(ok.body).toMatchObject({ status: 'APPROVED', decidedByName: expect.any(String) });
      await api(A).post(`/finance/other-payments/${payId}/approve`).expect(409);
      await api(bm).patch(`/finance/other-payments/${payId}`).send({ amount: 1 }).expect(409);
      await api(bm).delete(`/finance/other-payments/${payId}`).expect(409);
      await api(A).post(`/finance/other-payments/${collectId}/reject`).send({}).expect(400);
      const no = await api(A).post(`/finance/other-payments/${collectId}/reject`).send({ reason: 'Belge eksik' }).expect(200);
      expect(no.body).toMatchObject({ status: 'REJECTED', rejectReason: 'Belge eksik' });
      // Düzeltilen kayıt yeniden onaya düşer.
      const fixed = await api(bm).patch(`/finance/other-payments/${collectId}`).send({ description: 'Depozito iadesi (belgeli)' }).expect(200);
      expect(fixed.body).toMatchObject({ status: 'PENDING', rejectReason: null });
      await api(A).post(`/finance/other-payments/${collectId}/approve`).expect(200);
      const list = await api(A).get('/finance/other-payments').query(range(D3)).expect(200);
      expect(list.body.totals).toEqual({ payments: 30_000, collections: 10_000, pending: 0, pendingCount: 0 });
      expect((await api(A).get('/finance/other-payments').query({ ...range(D3), direction: 'COLLECTION' }).expect(200)).body.items).toHaveLength(1);
      expect((await auditActions('finance.other_payment_decided')).length).toBe(3);

      const tmp = await api(A).post('/finance/other-payments').send({ branchId: kadikoyId, businessDate: D3, paymentMethod: 'CASH', direction: 'PAYMENT', amount: 500, description: 'Silinecek' }).expect(201);
      await api(A).post(`/finance/other-payments/${tmp.body.id}/approve`).expect(200);
      await api(A).post(`/finance/other-payments/${tmp.body.id}/reset`).expect(200);
      await api(A).delete(`/finance/other-payments/${tmp.body.id}`).expect(204);
      await api(A).delete(`/finance/other-payments/${tmp.body.id}`).expect(404);
      const csv = await api(A).get('/finance/other-payments/export').query({ ...range(D3), format: 'csv' }).expect(200);
      expect(csv.text).toContain('Eski borç');
      expect(csv.text).not.toContain('Silinecek');
    });
  });

  // -------------------------------------------------------------------------
  describe('elle günlük ciro ve kasa verisi', () => {
    let merkezManualId: string;

    it('kasası bağlı olmayan şube günlük cirosunu ödeme kalemlerine göre girer', async () => {
      const res = await api(kmgr)
        .put('/finance/manual-revenue')
        .send({ branchId: kadikoyId, businessDate: D3, lines: [{ lineId: line.CASH, amount: 50_000 }, { lineId: line.CARD, amount: 30_000 }, { lineId: line.ONLINE, amount: 0 }], note: 'Defterden' })
        .expect(200);
      expect(res.body).toMatchObject({ total: 80_000, ignored: false, tillNet: null });
      expect(res.body.lines).toHaveLength(2);
      const day = await api(kmgr).get('/finance/manual-revenue/day').query({ branchId: kadikoyId, businessDate: D3 }).expect(200);
      expect(day.body).toMatchObject({ exists: true, origin: 'MANUAL', total: 80_000, tillNet: null, canManage: true });
      expect(day.body.lines.find((l: any) => l.kind === 'CASH').amount).toBe(50_000);

      const base = { branchId: kadikoyId, businessDate: D3 };
      await api(kmgr).put('/finance/manual-revenue').send({ ...base, businessDate: istDay(-1), lines: [] }).expect(400);
      await api(kmgr).put('/finance/manual-revenue').send({ ...base, lines: [{ lineId: A.branchId, amount: 5 }] }).expect(400);
      await api(kmgr).put('/finance/manual-revenue').send({ ...base, lines: [{ lineId: line.CASH, amount: 1 }, { lineId: line.CASH, amount: 2 }] }).expect(400);
      await api(kmgr).put('/finance/manual-revenue').send({ ...base, lines: [{ lineId: line.CASH, amount: -5 }] }).expect(400);
      await api(bm).put('/finance/manual-revenue').send({ ...base, lines: [] }).expect(403);
      await api(sl).put('/finance/manual-revenue').send({ ...base, branchId: A.branchId, lines: [] }).expect(403);
    });

    it('form açıkken başkasının girdiği ciro ezilmez; yanıtı kaybolan kaydın tekrarı kabul edilir', async () => {
      const at = { branchId: kadikoyId, businessDate: D3 };
      const open = async () => (await api(kmgr).get('/finance/manual-revenue/day').query(at).expect(200)).body;
      const put = (amount: number, version: string | null, note = 'Defterden') =>
        api(kmgr).put('/finance/manual-revenue').send({ ...at, lines: [{ lineId: line.CASH, amount }, { lineId: line.CARD, amount: 30_000 }], note, version });
      const first = await open();
      expect(first.version).toBeTruthy();
      // Boş günde açılmış form: kayıt bu arada girildi.
      expect((await put(300, null).expect(409)).body.code).toBe('REVENUE_CHANGED');
      await put(60_000, first.version).expect(200);
      await put(300, first.version).expect(409);
      await put(60_000, first.version, 'Başka not').expect(409);
      await put(60_000, first.version).expect(200);
      expect(await open()).toMatchObject({ total: 90_000, note: 'Defterden' });
      await put(50_000, (await open()).version).expect(200);
      await put(50_000, 'dün' as string).expect(400);
    });

    it('kasa verisi olan günde elle ciro sayılmaz: çift sayım olmaz', async () => {
      await pushSales(A.branchId, [
        { soldAt: ist(D3, '10:00').toISOString(), total: 100, payments: [{ method: 'CASH', amount: 100 }] },
        { soldAt: ist(D3, '11:00').toISOString(), total: 50, payments: [{ method: 'CARD', amount: 50 }] },
        { soldAt: ist(D3, '12:00').toISOString(), total: 20, payments: [{ method: 'Getir', amount: 20 }] },
        { soldAt: ist(D3, '13:00').toISOString(), total: -10, type: 'RETURN', payments: [{ method: 'CASH', amount: -10 }] },
        { soldAt: ist(D3, '14:00').toISOString(), total: 40, status: 'CANCELLED', payments: [{ method: 'CASH', amount: 40 }] },
      ]);
      const saved = await api(A)
        .put('/finance/manual-revenue')
        .send({ branchId: A.branchId, businessDate: D3, lines: [{ lineId: line.CASH, amount: 90_000 }] })
        .expect(200);
      expect(saved.body).toMatchObject({ total: 90_000, ignored: true, tillNet: 16_000 });
      merkezManualId = saved.body.id;

      const list = await api(A).get('/finance/manual-revenue').query(range(D3)).expect(200);
      expect(list.body).toMatchObject({ total: 80_000, ignoredCount: 1, salesModuleOn: true });
      expect(list.body.items.find((i: any) => i.branchId === A.branchId)).toMatchObject({ ignored: true, tillNet: 16_000 });

      const daily = await api(A).get('/finance/reports/daily').query(range(D3)).expect(200);
      const cells = Object.fromEntries(daily.body.days[0].branches.map((c: any) => [c.branchId, c]));
      expect(cells[A.branchId]).toMatchObject({ revenue: 16_000, revenueSource: 'TILL', manualIgnored: true, receipts: 3 });
      expect(cells[kadikoyId]).toMatchObject({ revenue: 80_000, revenueSource: 'MANUAL', manualIgnored: false });
      // 16.000 + 80.000; elle girilen 90.000 eklenmez.
      expect(daily.body.total.revenue).toBe(96_000);
      expect(daily.body.days[0].revenueSources.sort()).toEqual(['MANUAL', 'TILL']);

      const exp = await api(A).get('/finance/expenses').query({ ...range(D3), branchId: A.branchId }).expect(200);
      expect(exp.body.revenue.net).toBe(16_000);
    });

    it('satış modülü kapalıyken kasa verisi okunmaz, elle ciro geçerli olur', async () => {
      await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
      const daily = await api(A).get('/finance/reports/daily').query(range(D3)).expect(200);
      const cell = daily.body.days[0].branches.find((c: any) => c.branchId === A.branchId);
      expect(cell).toMatchObject({ revenue: 90_000, revenueSource: 'MANUAL', manualIgnored: false });
      expect(daily.body.total.revenue).toBe(170_000);
      await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
      const back = await api(A).get('/finance/reports/daily').query(range(D3)).expect(200);
      expect(back.body.total.revenue).toBe(96_000);
    });

    it('elle ciro silinir; şube müdürü başka şubenin kaydına dokunamaz', async () => {
      await api(kmgr).delete(`/finance/manual-revenue/${merkezManualId}`).expect(403);
      await api(B, B).delete(`/finance/manual-revenue/${merkezManualId}`).expect(403);
      await api(A).delete(`/finance/manual-revenue/${merkezManualId}`).expect(204);
      await api(A).delete(`/finance/manual-revenue/${merkezManualId}`).expect(404);
      const list = await api(A).get('/finance/manual-revenue').query(range(D3)).expect(200);
      expect(list.body).toMatchObject({ total: 80_000, ignoredCount: 0 });
      expect((await auditActions('finance.manual_revenue_deleted')).length).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  describe('gün sonu kasa kapanışı', () => {
    let d2Id: string; // Merkez D2 (kör sayımdan)
    let d1Id: string; // Merkez D1 (vardiya sorumlusu)
    let kd2Id: string; // Kadıköy D2 (kasasız: beyan ciro olur)
    let slExpenseId: string;
    let sessionId: string;

    const form = async (p: { token: string }, branchId: string, day: string) => (await api(p).get('/finance/closings/form').query({ branchId, businessDate: day }).expect(200)).body;

    it('form: kalemler, günün kasa giderleri, kör sayım ve kasa avansı önerisiyle gelir', async () => {
      // Kör sayım şablonu ve D2 gününün sayımı (33. aşama).
      const tpl = await api(A)
        .post('/counts/templates')
        .send({ businessId: A.businessId, name: 'Kapanış', items: [{ kind: 'CASH', name: 'Kasa', openingAmount: 500, tolerance: 10 }] })
        .expect(201);
      const counts = app.get(CountsService);
      const real = counts.now;
      counts.now = () => ist(D2, '22:00');
      try {
        const res = await api(staff)
          .post('/counts')
          .send({ templateId: tpl.body.id, branchId: A.branchId, entries: [{ itemId: tpl.body.items[0].id, counted: 700, cashOuts: [{ amount: 25, note: 'Ekmek' }] }] })
          .expect(201);
        sessionId = res.body.id;
      } finally {
        counts.now = real;
      }
      const f = await form(A, A.branchId, D2);
      expect(f.closing).toBeNull();
      expect(f.lines.map((l: any) => l.kind)).toEqual(['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'TRANSFER', 'ONLINE']);
      expect(f.opening).toEqual({ amount: 50_000, source: 'COUNT_TEMPLATE', previousDate: null });
      expect(f.blindCount).toMatchObject({ sessionId, countedCash: 70_000, countedByName: 'Ali Personel', cashOuts: [{ amount: 2_500, note: 'Ekmek' }] });
      expect(f.cashExpenses).toEqual([]);
      expect(f.system).toBeNull();
      expect(f.canSaveAsRevenue).toBe(true);
      expect(f.warnings).toEqual([]);
      expect(f.expenseCategories.length).toBe(13);
      expect(f.denominations).toEqual(expect.arrayContaining([20_000, 5]));
      expect(f.permissions).toMatchObject({ canWrite: true, seesSystem: true, canApprove: true, canDelete: true });
      await api(A).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: istDay(-1) }).expect(400);

      // D3: kasa verisi ve o günün kasadan ödenen gideri görünür.
      const f3 = await form(A, A.branchId, D3);
      expect(f3.system).toMatchObject({ source: 'TILL', total: 16_000, receipts: 3, unallocated: 0 });
      expect(f3.cashExpenses).toEqual([expect.objectContaining({ amount: 5_000, description: 'Pazar alışverişi', canManage: true })]);
      expect(f3.cashExpensesTotal).toBe(5_000);
      expect(f3.canSaveAsRevenue).toBe(false);
    });

    it('doğrulama: sayım, devreden kasa ve kalemler', async () => {
      const base = { branchId: A.branchId, businessDate: D2, openingFloat: 50_000, carryOver: 50_000, lines: [] as object[] };
      await api(A).put('/finance/closings').send(base).expect(400);
      await api(A).put('/finance/closings').send({ ...base, countedCash: 40_000 }).expect(400);
      await api(A).put('/finance/closings').send({ ...base, countedCash: 70_000, lines: [{ lineId: line.CASH, declared: 5 }] }).expect(400);
      await api(A).put('/finance/closings').send({ ...base, countedCash: 70_000, lines: [{ lineId: A.branchId, declared: 5 }] }).expect(400);
      await api(A).put('/finance/closings').send({ ...base, countedCash: 70_000, lines: [{ lineId: line.CARD, declared: 5 }, { lineId: line.CARD, declared: 6 }] }).expect(400);
      await api(A).put('/finance/closings').send({ ...base, denominations: [{ value: 300, count: 1 }] }).expect(400);
      await api(A).put('/finance/closings').send({ ...base, countedCash: 70_000, countSessionId: A.branchId }).expect(400);
      await api(A).put('/finance/closings').send({ ...base, businessDate: istDay(-1), countedCash: 70_000 }).expect(400);
      await api(staff).put('/finance/closings').send({ ...base, countedCash: 70_000 }).expect(403);
    });

    it('taslak kaydedilir, gönderilir, onaylanır; kör sayımın nakdi kullanılır', async () => {
      const body = { branchId: A.branchId, businessDate: D2, openingFloat: 50_000, countedCash: 70_000, carryOver: 50_000, lines: [{ lineId: line.CARD, declared: 12_000 }], countSessionId: sessionId, note: ' İlk kapanış ' };
      const draft = await api(A).put('/finance/closings').send(body).expect(200);
      expect(draft.body).toMatchObject({
        status: 'DRAFT',
        statusLabel: 'Taslak',
        countedCash: 70_000,
        cashExpenses: 0,
        cashDeclared: 20_000,
        declaredTotal: 32_000,
        handedOver: 20_000,
        carryOver: 50_000,
        countSessionId: sessionId,
        note: 'İlk kapanış',
        submittedAt: null,
        system: null,
        totalDiff: null,
        verdict: 'NO_SYSTEM',
      });
      d2Id = draft.body.id;
      // Taslak onaylanamaz.
      await api(A).post(`/finance/closings/${d2Id}/approve`).send({}).expect(409);
      const sent = await api(A).put('/finance/closings').send({ ...body, submit: true }).expect(200);
      expect(sent.body).toMatchObject({ id: d2Id, status: 'SUBMITTED', submittedByName: expect.any(String) });
      expect(sent.body.submittedAt).not.toBeNull();
      const ok = await api(A).post(`/finance/closings/${d2Id}/approve`).send({}).expect(200);
      expect(ok.body).toMatchObject({ status: 'APPROVED', statusLabel: 'Onaylandı', approvedByName: expect.any(String), verdict: 'NO_SYSTEM' });
      await api(A).post(`/finance/closings/${d2Id}/approve`).send({}).expect(409);
      expect((await auditActions('finance.closing_saved')).length).toBe(1);
      expect((await auditActions('finance.closing_submitted')).length).toBe(1);
      expect((await auditActions('finance.closing_approved'))[0].meta).toMatchObject({ businessDate: D2, declaredTotal: 32_000, verdict: 'NO_SYSTEM' });
    });

    it('kapanış giren kişi sistem tutarını ve farkı görmez (kör beyan)', async () => {
      await pushSales(A.branchId, [
        { soldAt: ist(D1, '10:00').toISOString(), total: 200, payments: [{ method: 'CASH', amount: 200 }] },
        { soldAt: ist(D1, '12:00').toISOString(), total: 100, payments: [{ method: 'CARD', amount: 100 }] },
      ]);
      const f = await form(sl, A.branchId, D1);
      expect(f.system).toBeNull();
      expect(f.permissions).toMatchObject({ canSubmit: true, canEdit: false, canApprove: false, seesSystem: false, canWrite: true });
      // Açılış önerisi önceki kapanışın devreden kasası.
      expect(f.opening).toEqual({ amount: 50_000, source: 'PREVIOUS_CLOSING', previousDate: D2 });
      expect(f.cashExpenses).toEqual([expect.objectContaining({ amount: 2_000, description: 'Ekmek', canManage: true })]);
      slExpenseId = f.cashExpenses[0].id;
      // İki günden eski güne ve başka şubeye yazamaz.
      expect((await form(sl, A.branchId, D3)).permissions.canWrite).toBe(false);
      await api(sl).get('/finance/closings/form').query({ branchId: kadikoyId, businessDate: D1 }).expect(403);
      const old = { branchId: A.branchId, businessDate: D3, openingFloat: 0, countedCash: 0, carryOver: 0, lines: [] };
      await api(sl).put('/finance/closings').send(old).expect(403);
      await api(sl).put('/finance/closings').send({ ...old, branchId: kadikoyId, businessDate: D1 }).expect(403);

      const body = {
        branchId: A.branchId,
        businessDate: D1,
        openingFloat: 50_000,
        denominations: [{ value: 20_000, count: 3 }, { value: 5_000, count: 1 }, { value: 100, count: 30 }, { value: 50, count: 0 }],
        countedCash: 1,
        carryOver: 50_000,
        lines: [{ lineId: line.CARD, declared: 10_000 }],
      };
      const draft = await api(sl).put('/finance/closings').send(body).expect(200);
      // Sayılan nakit banknot sayımından: 60.000 + 5.000 + 3.000. Nakit beyanı: 68.000 - 50.000 + 2.000 (kasadan ödenen gider).
      expect(draft.body).toMatchObject({ status: 'DRAFT', countedCash: 68_000, cashExpenses: 2_000, cashDeclared: 20_000, declaredTotal: 30_000, handedOver: 18_000 });
      expect(draft.body.denominations).toEqual([{ value: 20_000, count: 3 }, { value: 5_000, count: 1 }, { value: 100, count: 30 }]);
      expect(draft.body).toMatchObject({ system: null, totalDiff: null, verdict: null, verdictLabel: null, systemChanged: false });
      expect(draft.body.lines.every((l: any) => l.system === null && l.diff === null)).toBe(true);
      d1Id = draft.body.id;

      const sent = await api(sl).put('/finance/closings').send({ ...body, submit: true }).expect(200);
      expect(sent.body).toMatchObject({ status: 'SUBMITTED', submittedByName: 'Sorumlu Merkez', system: null, totalDiff: null });
      const row = (await api(sl).get('/finance/closings').query(range(D1)).expect(200)).body.items[0];
      expect(row).toMatchObject({ closingId: d1Id, status: 'SUBMITTED', declaredTotal: 30_000, systemTotal: null, totalDiff: null, verdict: null });
      const detail = await api(sl).get(`/finance/closings/${d1Id}`).expect(200);
      expect(detail.body).toMatchObject({ system: null, totalDiff: null });
      expect(JSON.stringify(detail.body)).not.toContain('"system":{');

      // Gönderdikten sonra kendisi değiştiremez; kasa giderini de düzeltemez.
      await api(sl).put('/finance/closings').send({ ...body, submit: true }).expect(403);
      await api(sl).patch(`/finance/expenses/${slExpenseId}`).send({ amount: 1 }).expect(403);
      await api(sl).post(`/finance/closings/${d1Id}/approve`).send({}).expect(403);
      await api(sl).delete(`/finance/closings/${d1Id}`).expect(403);
      // Gün sonu e-postası varsayılan kapalı.
      expect(mail.sent.filter((m) => m.subject.includes('kasa kapanışı') || m.subject.includes('Gün sonu'))).toEqual([]);
    });

    it('gönderilen kapanış onaylayana bildirilir; yönetici sistem tutarını ve farkı görür', async () => {
      const mine = await notes(A, 'FINANCE_CLOSING_SUBMITTED');
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ entityType: 'CASH_CLOSING', entityId: d1Id, link: `/panel/finans/kasa-kapanisi?sube=${A.branchId}&gun=${D1}` });
      expect(mine[0].body).toContain('Sorumlu Merkez');
      expect(await notes(sl, 'FINANCE_CLOSING_SUBMITTED')).toEqual([]);
      expect(await notes(bm, 'FINANCE_CLOSING_SUBMITTED')).toEqual([]);

      const detail = await api(bm).get(`/finance/closings/${d1Id}`).expect(200);
      expect(detail.body).toMatchObject({ system: { source: 'TILL', total: 30_000, receipts: 2 }, totalDiff: 0, verdict: 'OK', systemChanged: false });
      const byKind = Object.fromEntries(detail.body.lines.map((l: any) => [l.name, l]));
      expect(byKind.Nakit).toMatchObject({ declared: 20_000, system: 20_000, diff: 0 });
      expect(detail.body.permissions).toMatchObject({ canEdit: true, canApprove: false, seesSystem: true });
    });

    it('düzenleme yetkisi olan gönderilmiş kapanışı düzeltir; fark ve kalem kayması hesaplanır', async () => {
      const body = { branchId: A.branchId, businessDate: D1, openingFloat: 50_000, countedCash: 67_000, carryOver: 50_000, lines: [{ lineId: line.CARD, declared: 11_000 }] };
      const shifted = await api(bm).put('/finance/closings').send(body).expect(200);
      // Toplam tutuyor ama nakit 1.000 eksik, kart 1.000 fazla: kalemler arası kayma.
      expect(shifted.body).toMatchObject({ status: 'SUBMITTED', submittedByName: 'Sorumlu Merkez', cashDeclared: 19_000, declaredTotal: 30_000, totalDiff: 0, verdict: 'SHIFTED' });
      const short = await api(bm).put('/finance/closings').send({ ...body, lines: [{ lineId: line.CARD, declared: 10_000 }] }).expect(200);
      expect(short.body).toMatchObject({ totalDiff: -1_000, verdict: 'DIFF', verdictLabel: expect.any(String) });
      const fixed = await api(bm).put('/finance/closings').send({ ...body, countedCash: 68_000, lines: [{ lineId: line.CARD, declared: 10_000 }] }).expect(200);
      expect(fixed.body).toMatchObject({ totalDiff: 0, verdict: 'OK' });
      const edits = await auditActions('finance.closing_edited');
      expect(edits).toHaveLength(3);
      expect(edits[0].meta.before).toMatchObject({ countedCash: 67_000 });
      // Şube müdürü onaylayamaz ve silemez.
      await api(bm).post(`/finance/closings/${d1Id}/approve`).send({}).expect(403);
      await api(bm).delete(`/finance/closings/${d1Id}`).expect(403);
      // Düzeltme yeni bir "gönderildi" bildirimi üretmez.
      expect(await notes(A, 'FINANCE_CLOSING_SUBMITTED')).toHaveLength(1);
    });

    it('onaylanan kapanış kilitlenir: değişmez, silinmez, o günün kasa gideri oynamaz', async () => {
      const ok = await api(A).post(`/finance/closings/${d1Id}/approve`).send({}).expect(200);
      expect(ok.body).toMatchObject({ status: 'APPROVED', verdict: 'OK', totalDiff: 0 });
      const body = { branchId: A.branchId, businessDate: D1, openingFloat: 50_000, countedCash: 1, carryOver: 0, lines: [] };
      await api(A).put('/finance/closings').send(body).expect(409);
      await api(A).delete(`/finance/closings/${d1Id}`).expect(409);
      const exp = { branchId: A.branchId, categoryId: cat['Diğer'], businessDate: D1, amount: 300 };
      await api(A).post('/finance/expenses').send({ ...exp, paymentMethod: 'CASH_REGISTER' }).expect(409);
      await api(A).patch(`/finance/expenses/${slExpenseId}`).send({ amount: 9 }).expect(409);
      await api(A).delete(`/finance/expenses/${slExpenseId}`).expect(409);
      // Kasadan ödenmeyen gider kapanışı etkilemez: yazılabilir.
      const card = await api(A).post('/finance/expenses').send({ ...exp, paymentMethod: 'CARD' }).expect(201);
      await api(A).delete(`/finance/expenses/${card.body.id}`).expect(204);
      const f = await form(sl, A.branchId, D1);
      expect(f.permissions.canWrite).toBe(false);
      expect(f.closing.status).toBe('APPROVED');
    });

    it('onaydan sonra gelen satış "sistem değişti" olarak işaretlenir; yeniden açılır ve yeniden gönderilir', async () => {
      await pushSales(A.branchId, [{ soldAt: ist(D1, '23:10').toISOString(), total: 10, payments: [{ method: 'CASH', amount: 10 }] }]);
      const detail = await api(A).get(`/finance/closings/${d1Id}`).expect(200);
      expect(detail.body).toMatchObject({ status: 'APPROVED', systemChanged: true, totalDiff: -1_000, verdict: 'DIFF' });
      const row = (await api(A).get('/finance/closings').query(range(D1)).expect(200)).body;
      expect(row.items.find((r: any) => r.branchId === A.branchId)).toMatchObject({ systemChanged: true, systemTotal: 31_000, totalDiff: -1_000 });
      expect(row.summary).toMatchObject({ diffDays: 1, totalDiff: -1_000 });

      await api(A).post(`/finance/closings/${d1Id}/reopen`).send({}).expect(400);
      await api(bm).post(`/finance/closings/${d1Id}/reopen`).send({ reason: 'Geç gelen satış' }).expect(403);
      const reopened = await api(A).post(`/finance/closings/${d1Id}/reopen`).send({ reason: 'Geç gelen satış var, yeniden sayın' }).expect(200);
      expect(reopened.body).toMatchObject({ status: 'REOPENED', statusLabel: 'Yeniden açıldı', approvedAt: null, reopenReason: 'Geç gelen satış var, yeniden sayın' });
      await api(A).post(`/finance/closings/${d1Id}/reopen`).send({ reason: 'Bir daha' }).expect(409);
      const told = await notes(sl, 'FINANCE_CLOSING_REOPENED');
      expect(told).toHaveLength(1);
      expect(told[0].body).toContain('Geç gelen satış var');

      // Giren kişi düzeltip yeniden gönderir: 1.000 kuruş daha saydı.
      const again = await api(sl)
        .put('/finance/closings')
        .send({ branchId: A.branchId, businessDate: D1, openingFloat: 50_000, countedCash: 69_000, carryOver: 50_000, lines: [{ lineId: line.CARD, declared: 10_000 }], submit: true })
        .expect(200);
      expect(again.body).toMatchObject({ id: d1Id, status: 'SUBMITTED', declaredTotal: 31_000 });
      expect((await api(A).get(`/finance/closings/${d1Id}`).expect(200)).body).toMatchObject({ totalDiff: 0, verdict: 'OK', systemChanged: false });
      expect((await auditActions('finance.closing_reopened'))[0].meta).toMatchObject({ was: 'APPROVED', reason: 'Geç gelen satış var, yeniden sayın' });
    });

    it('silme ayrı yetkidir; silinen gün "Girilmedi" ve eksik görünür', async () => {
      await api(sl).delete(`/finance/closings/${d1Id}`).expect(403);
      await api(bm).delete(`/finance/closings/${d1Id}`).expect(403);
      await api(A).delete(`/finance/closings/${d1Id}`).expect(204);
      await api(A).get(`/finance/closings/${d1Id}`).expect(404);
      const deleted = await auditActions('finance.closing_deleted');
      expect(deleted[0].meta).toMatchObject({ businessDate: D1, status: 'SUBMITTED', countedCash: 69_000 });

      const list = await api(bm).get('/finance/closings').query({ from: D3, to: D0 }).expect(200);
      const by = Object.fromEntries(list.body.items.map((r: any) => [r.businessDate, r]));
      // İlk kapanış D2'de girildi: öncesi takip edilmez, sonrası edilir.
      expect(by[D3]).toMatchObject({ status: 'NOT_ENTERED', statusLabel: 'Girilmedi', tracked: false, missing: false, systemTotal: 16_000, cashExpenses: 5_000 });
      expect(by[D2]).toMatchObject({ status: 'APPROVED', tracked: true, missing: false, closingId: d2Id });
      expect(by[D1]).toMatchObject({ status: 'NOT_ENTERED', closingId: null, tracked: true, missing: true, systemTotal: 31_000, cashExpenses: 2_000 });
      // Bugün henüz bitmedi: eksik sayılmaz.
      expect(by[D0]).toMatchObject({ status: 'NOT_ENTERED', tracked: true, missing: false });
      expect(list.body.items).toHaveLength(4);
      expect(list.body.summary).toMatchObject({ entered: 1, missing: 1, pendingApproval: 0 });
      const onlyMissing = await api(bm).get('/finance/closings').query({ from: D3, to: D0, status: 'NOT_ENTERED' }).expect(200);
      expect(onlyMissing.body.items).toHaveLength(3);
      await api(A).get('/finance/closings').query({ from: istDay(100), to: D0 }).expect(400);
    });

    it('bitmemiş gün uyarıyla gönderilir ama gün bitmeden onaylanmaz', async () => {
      const body = { branchId: kadikoyId, businessDate: D0, openingFloat: 0, countedCash: 10_000, carryOver: 0, lines: [], submit: true };
      const res = await api(kmgr).put('/finance/closings').send(body).expect(409);
      expect(res.body.code).toBe('CLOSING_WARNINGS');
      expect(res.body.warnings.map((w: any) => w.code)).toEqual(['DAY_OPEN']);
      // Taslak uyarıya takılmaz.
      await api(kmgr).put('/finance/closings').send({ ...body, submit: false }).expect(200);
      const sent = await api(kmgr).put('/finance/closings').send({ ...body, acknowledgeWarnings: true }).expect(200);
      expect(sent.body.status).toBe('SUBMITTED');
      expect((await auditActions('finance.closing_submitted'))[0].meta.acknowledgedWarnings).toEqual(['DAY_OPEN']);
      const no = await api(A).post(`/finance/closings/${sent.body.id}/approve`).send({ overrideStale: true, reason: 'Acele' }).expect(409);
      expect(no.body.code).toBe('CLOSING_DAY_OPEN');
      // Gün bitince onaylanır.
      const real = closings.now;
      closings.now = () => ist(istDay(-1), '09:00');
      try {
        await setLastData(`now() + interval '1 day'`);
        const ok = await api(A).post(`/finance/closings/${sent.body.id}/approve`).send({}).expect(200);
        expect(ok.body.status).toBe('APPROVED');
      } finally {
        closings.now = real;
        await setLastData('now()');
      }
    });

    it('kasadan veri gecikiyorsa gönderirken uyarır, onay gerekçe ister', async () => {
      await setLastData(`now() - interval '30 days'`);
      try {
        const body = { branchId: kadikoyId, businessDate: D2, openingFloat: 10_000, countedCash: 40_000, carryOver: 10_000, lines: [{ lineId: line.CARD, declared: 25_000 }], submit: true, saveAsRevenue: true };
        const f = await form(kmgr, kadikoyId, D2);
        expect(f.warnings.map((w: any) => w.code)).toEqual(['STALE_DATA']);
        expect(f.canSaveAsRevenue).toBe(true);
        const res = await api(kmgr).put('/finance/closings').send(body).expect(409);
        expect(res.body.code).toBe('CLOSING_WARNINGS');
        expect(res.body.warnings.map((w: any) => w.code)).toEqual(['STALE_DATA']);
        const sent = await api(kmgr).put('/finance/closings').send({ ...body, acknowledgeWarnings: true }).expect(200);
        // Kasa verisi ve elle ciro yok: beyan günün cirosu olur, karşılaştırma yapılmaz.
        expect(sent.body).toMatchObject({ status: 'SUBMITTED', cashDeclared: 30_000, declaredTotal: 55_000, system: null, verdict: 'NO_SYSTEM' });
        kd2Id = sent.body.id;

        const no = await api(A).post(`/finance/closings/${kd2Id}/approve`).send({}).expect(409);
        expect(no.body.code).toBe('CLOSING_STALE_DATA');
        await api(A).post(`/finance/closings/${kd2Id}/approve`).send({ overrideStale: true }).expect(409);
        await api(A).post(`/finance/closings/${kd2Id}/approve`).send({ overrideStale: true, reason: 'x' }).expect(400);
        const ok = await api(A).post(`/finance/closings/${kd2Id}/approve`).send({ overrideStale: true, reason: 'Kasa arızalıydı, Z raporuyla karşılaştırdım' }).expect(200);
        expect(ok.body).toMatchObject({ status: 'APPROVED', staleOverrideReason: 'Kasa arızalıydı, Z raporuyla karşılaştırdım' });
        expect((await auditActions('finance.closing_approved'))[0].meta.staleOverrideReason).toContain('Z raporuyla');
      } finally {
        await setLastData('now()');
      }
    });

    it('kasası olmayan şubede kapanış beyanı günün cirosu olur; kapanış silinince o da kalkar', async () => {
      const day = await api(kmgr).get('/finance/manual-revenue/day').query({ branchId: kadikoyId, businessDate: D2 }).expect(200);
      expect(day.body).toMatchObject({ exists: true, origin: 'CLOSING', total: 55_000 });
      const daily = await api(A).get('/finance/reports/daily').query({ ...range(D2), branchId: kadikoyId }).expect(200);
      expect(daily.body.days[0].branches[0]).toMatchObject({ revenue: 55_000, revenueSource: 'MANUAL', closingStatus: 'APPROVED', diff: null });
      const f = await form(A, kadikoyId, D2);
      expect(f).toMatchObject({ revenueFromClosing: true, canSaveAsRevenue: true, system: null });

      // Elle girilmiş ciro varsa kapanış onun üzerine yazmaz ve beyan onunla karşılaştırılır.
      const body = { branchId: kadikoyId, businessDate: D3, openingFloat: 0, countedCash: 49_000, carryOver: 0, lines: [{ lineId: line.CARD, declared: 30_000 }], submit: true, saveAsRevenue: true };
      const d3 = await api(kmgr).put('/finance/closings').send(body).expect(200);
      expect(d3.body).toMatchObject({ declaredTotal: 79_000, system: { source: 'MANUAL', total: 80_000 }, totalDiff: -1_000, verdict: 'DIFF' });
      expect((await api(kmgr).get('/finance/manual-revenue/day').query({ branchId: kadikoyId, businessDate: D3 }).expect(200)).body).toMatchObject({ origin: 'MANUAL', total: 80_000 });
      // Şube müdürü silemez; hesap sahibi siler. Elle girilen ciro yerinde kalır.
      await api(kmgr).delete(`/finance/closings/${d3.body.id}`).expect(403);
      await api(A).delete(`/finance/closings/${d3.body.id}`).expect(204);
      expect((await api(kmgr).get('/finance/manual-revenue/day').query({ branchId: kadikoyId, businessDate: D3 }).expect(200)).body.exists).toBe(true);
    });

    it('arşivlenen ödeme kalemi eski kapanışta görünmeye devam eder', async () => {
      await api(A).post(`/finance/payment-lines/${line.TRANSFER}/archive`).expect(200);
      const f = await form(A, A.branchId, D0);
      expect(f.lines.map((l: any) => l.kind)).toEqual(['CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'ONLINE']);
      const old = await api(A).get(`/finance/closings/${d2Id}`).expect(200);
      expect(old.body.lines.find((l: any) => l.kind === 'TRANSFER')).toMatchObject({ declared: 0 });
      await api(A).put('/finance/closings').send({ branchId: A.branchId, businessDate: D0, openingFloat: 0, countedCash: 0, carryOver: 0, lines: [{ lineId: line.TRANSFER, declared: 5 }] }).expect(400);
      await api(A).post(`/finance/payment-lines/${line.TRANSFER}/restore`).expect(200);
    });
  });

  // -------------------------------------------------------------------------
  describe('eksik gün sonu hatırlatması ve e-posta özeti', () => {
    it('şube ayarları: varsayılanlar, kapsam ve doğrulama', async () => {
      const res = await api(A).get('/finance/branch-settings').expect(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0]).toMatchObject({ branchId: A.branchId, closingRequired: true, reminderHour: 10, staleAfterHours: 12, closingTolerance: 100, dailyEmailEnabled: false, canManage: true });
      await api(A).put(`/finance/branch-settings/${A.branchId}`).send({ reminderHour: 24 }).expect(400);
      await api(bm).put(`/finance/branch-settings/${kadikoyId}`).send({ closingRequired: false }).expect(403);
      await api(sl).put(`/finance/branch-settings/${A.branchId}`).send({ closingRequired: false }).expect(403);
      const off = await api(kmgr).put(`/finance/branch-settings/${kadikoyId}`).send({ closingRequired: false }).expect(200);
      expect(off.body).toMatchObject({ closingRequired: false, reminderHour: 10 });
      expect((await api(bm).get('/finance/branch-settings').expect(200)).body.items.map((s: any) => s.branchId)).toEqual([A.branchId]);
      expect((await auditActions('finance.settings_updated')).length).toBe(1);
    });

    it('dünün kapanışı girilmediyse hatırlatma saatinden sonra bir kez bildirim gider', async () => {
      const real = closings.now;
      try {
        closings.now = () => ist(D0, '09:00');
        expect((await closings.runReminders()).filter((r) => r.branchId === A.branchId || r.branchId === kadikoyId)).toEqual([]);
        closings.now = () => ist(D0, '11:00');
        const out = (await closings.runReminders()).filter((r) => r.branchId === A.branchId || r.branchId === kadikoyId);
        // Kadıköy'de takip kapalı. Merkez'de kapanış girebilenler: hesap sahibi, şube müdürü, vardiya sorumlusu.
        expect(out).toEqual([{ branchId: A.branchId, day: D1, notified: 3 }]);
        expect((await closings.runReminders()).filter((r) => r.branchId === A.branchId)).toEqual([]);
      } finally {
        closings.now = real;
      }
      const mine = await notes(sl, 'FINANCE_CLOSING_MISSING');
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ link: `/panel/finans/kasa-kapanisi?sube=${A.branchId}&gun=${D1}` });
      expect(mine[0].title).toContain(merkezName);
      expect(await notes(bm, 'FINANCE_CLOSING_MISSING')).toHaveLength(1);
      expect(await notes(kmgr, 'FINANCE_CLOSING_MISSING')).toEqual([]);
      expect(await notes(staff, 'FINANCE_CLOSING_MISSING')).toEqual([]);
      // Bildirim tercihlerinde kendi başlığı var.
      const prefs = await api(sl).get('/notifications/preferences').expect(200);
      expect(JSON.stringify(prefs.body)).toContain('FINANCE');
    });

    it('gün sonu e-postası açıksa ilk gönderimde, e-postası doğrulanmış gider görüntüleyicilerine bir kez gider', async () => {
      // İzni kişiye özel kaldırılan müdür, aynı roldeki öteki müdür alsa da özeti almaz.
      const [allowed, revoked] = [await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Özet Alan'), await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Özet Almayan')];
      const emailOf = async (p: Person) => (await db.query('UPDATE users SET email_verified_at = now() WHERE id = (SELECT user_id FROM memberships WHERE id = $1) RETURNING email', [p.membershipId])).rows[0].email as string;
      const [allowedMail, revokedMail] = [await emailOf(allowed), await emailOf(revoked)];
      await api(A).put(`/members/${revoked.membershipId}/permission-overrides/FINANCE_VIEW`).send({ effect: 'REVOKE' }).expect(200);
      const before = mail.sent.length;
      await api(A).put(`/finance/branch-settings/${A.branchId}`).send({ dailyEmailEnabled: true }).expect(200);
      const body = { branchId: A.branchId, businessDate: D1, openingFloat: 50_000, countedCash: 69_000, carryOver: 50_000, lines: [{ lineId: line.CARD, declared: 10_000 }], submit: true };
      const sent = await api(sl).put('/finance/closings').send(body).expect(200);
      const mails = mail.sent.slice(before);
      expect(mails.length).toBeGreaterThanOrEqual(1);
      const own = mails.find((m) => m.to === A.email)!;
      expect(own).toBeDefined();
      expect(own.subject).toContain(merkezName);
      expect(own.text).toContain('Sorumlu Merkez');
      expect(own.text).toContain('310,00');
      expect(own.text).toContain(`/panel/finans/kasa-kapanisi?sube=${A.branchId}&gun=${D1}`);
      expect(new Set(mails.map((m) => m.to)).size).toBe(mails.length);
      expect(mails.map((m) => m.to)).toContain(allowedMail);
      expect(mails.map((m) => m.to)).not.toContain(revokedMail);
      // Düzeltme ve yeniden gönderme ikinci e-postayı üretmez.
      const count = mail.sent.length;
      await api(bm).put('/finance/closings').send({ ...body, submit: undefined }).expect(200);
      await api(A).post(`/finance/closings/${sent.body.id}/reopen`).send({ reason: 'Deneme için yeniden' }).expect(200);
      await api(sl).put('/finance/closings').send(body).expect(200);
      expect(mail.sent.length).toBe(count);
      // Gönderilen kapanış için hatırlatma gitmez.
      const real = closings.now;
      closings.now = () => ist(D0, '12:00');
      try {
        expect((await closings.runReminders()).filter((r) => r.branchId === A.branchId)).toEqual([]);
      } finally {
        closings.now = real;
      }
    });
  });

  // -------------------------------------------------------------------------
  describe('raporlar', () => {
    it('günlük işletme özeti: ciro, gider, kasa farkı; şube karşılaştırması ve gün dökümü', async () => {
      const res = await api(A).get('/finance/reports/daily').query({ from: D3, to: D1 }).expect(200);
      expect(res.body.days.map((d: any) => d.date)).toEqual([D1, D2, D3]);
      expect(res.body.wasteIncluded).toBe(false);
      const d3 = res.body.days[2];
      // D3: Merkez 5.000 + 21.000 + 1.600 (ödenen ekmek); Kadıköy 7.000.
      expect(d3).toMatchObject({ revenue: 96_000, expenses: 34_600, net: 61_400, hasRevenue: true, closingsEntered: 0 });
      const d2 = res.body.days[1];
      expect(d2).toMatchObject({ revenue: 55_000, expenses: 0, closingsEntered: 2 });
      const d1 = res.body.days[0];
      expect(d1).toMatchObject({ revenue: 31_000, expenses: 2_000, diff: 0, closingsEntered: 1 });
      const by = Object.fromEntries(res.body.byBranch.map((b: any) => [b.branchId, b]));
      expect(by[A.branchId]).toMatchObject({ revenue: 47_000, expenses: 29_600, net: 17_400, daysWithRevenue: 2, manualDays: 0, closingsEntered: 2 });
      expect(by[kadikoyId]).toMatchObject({ revenue: 135_000, expenses: 7_000, daysWithRevenue: 2, manualDays: 2, closingsEntered: 1 });
      expect(res.body.total).toMatchObject({ revenue: 182_000, expenses: 36_600, net: 145_400 });
      expect(res.body.total.expenseRatioPct).toBeCloseTo(20.1, 1);

      const day = await api(A).get('/finance/reports/daily/day').query({ branchId: A.branchId, businessDate: D3 }).expect(200);
      expect(day.body.revenue).toMatchObject({ source: 'TILL', net: 16_000, receipts: 3, unallocated: 0 });
      expect(Object.fromEntries(day.body.revenue.lines.map((l: any) => [l.name, l.amount]))).toEqual({ Nakit: 9_000, 'Kredi kartı (banka POS)': 5_000, Getir: 2_000 });
      expect(day.body.expenses.map((e: any) => e.amount).sort((a: number, b: number) => a - b)).toEqual([1_600, 5_000, 21_000]);

      // Şube müdürü yalnızca kendi şubesini görür.
      const mine = await api(bm).get('/finance/reports/daily').query({ from: D3, to: D1 }).expect(200);
      expect(mine.body.branches.map((b: any) => b.id)).toEqual([A.branchId]);
      expect(mine.body.total.revenue).toBe(47_000);
      await api(bm).get('/finance/reports/daily').query({ from: D3, to: D1, branchId: kadikoyId }).expect(403);
      await api(bm).get('/finance/reports/daily/day').query({ branchId: kadikoyId, businessDate: D3 }).expect(403);
    });

    it('gider grafiği ve kasa kapanış giderleri', async () => {
      const chart = await api(A).get('/finance/reports/expenses').query({ ...range(D3), groupBy: 'day' }).expect(200);
      expect(chart.body.buckets).toHaveLength(1);
      expect(chart.body.buckets[0]).toMatchObject({ key: D3, total: 34_600, manual: 33_000, recurring: 1_600, closing: 0, revenue: 96_000 });
      expect(chart.body.buckets[0].ratioPct).toBeCloseTo(36, 0);
      expect(chart.body.categories[0]).toMatchObject({ name: 'Kira', total: 21_000 });
      const monthly = await api(A).get('/finance/reports/expenses').query({ from: D3, to: D0, groupBy: 'month' }).expect(200);
      expect(monthly.body.total.amount).toBe(36_600);
      expect(monthly.body.total.closing).toBe(2_000);

      const cash = await api(A).get('/finance/reports/closing-expenses').query({ from: D3, to: D0 }).expect(200);
      expect(cash.body.total).toMatchObject({ amount: 7_000, count: 2 });
      // u-rapor-satis (44): kasa gideri ile kasa açığı/fazlası aynı tabloda; kapanışı olmayan gün tabloda yok.
      expect(cash.body.byClosing.find((c: any) => c.businessDate === D1 && c.branchId === A.branchId)).toMatchObject({ expenses: 2_000, expenseCount: 1, diff: 0, shortage: 0, surplus: 0, closingStatus: 'SUBMITTED' });
      expect(cash.body.byClosing.find((c: any) => c.businessDate === D3)).toBeUndefined();
      expect(cash.body.total.shortage).toBe(cash.body.byClosing.reduce((a: number, c: any) => a + c.shortage, 0));
      expect(cash.body.items.find((i: any) => i.businessDate === D1).dayDiff).toBe(0);
      expect(cash.body.items.find((i: any) => i.businessDate === D3).dayDiff).toBeNull();
      expect(cash.body.items.map((i: any) => [i.businessDate, i.amount, i.closingStatus])).toEqual([
        [D1, 2_000, 'SUBMITTED'],
        [D3, 5_000, 'NOT_ENTERED'],
      ]);
      const csv = await api(A).get('/finance/reports/closing-expenses/export').query({ from: D3, to: D0, format: 'csv' }).expect(200);
      expect(csv.text).toContain('Pazar alışverişi');
      expect(csv.text).toContain('Günün kasa farkı');
    });

    it('kasa giderleri kategoriye ve açıklamaya göre toplanır; 366 gün açılır; Excel satırları taşır', async () => {
      const older = istDay(41);
      const newer = istDay(40);
      const add = async (businessDate: string, category: string, description: string | undefined, amount: number, paymentMethod = 'CASH_REGISTER') => {
        await api(A).post('/finance/expenses').send({ branchId: A.branchId, categoryId: cat[category], businessDate, description, amount, paymentMethod }).expect(201);
      };
      await add(older, 'Malzeme ve hammadde', 'Su  Damacana', 4_000);
      await add(newer, 'Diğer', 'su damacana', 2_000);
      await add(newer, 'Diğer', undefined, 1_500);
      await add(newer, 'Malzeme ve hammadde', 'Ekmek', 2_500);
      // Gider formu çift boşluğu kayıtta teke indirir; başka yoldan yazılmış kayıt da aynı satırda toplanmalı.
      const spaced = await db.query(`UPDATE expenses SET description = 'Su  Damacana' WHERE account_id = $1 AND business_date = $2 AND description ILIKE 'su%damacana'`, [A.accountId, older]);
      expect(spaced.rowCount).toBe(1);
      // Kasadan ödenmeyen gider bu rapora girmez.
      await add(newer, 'Diğer', 'Ekmek', 9_000, 'BANK_TRANSFER');
      const q = { from: older, to: newer };
      const res = (await api(A).get('/finance/reports/closing-expenses').query(q).expect(200)).body;
      expect(res.total).toMatchObject({ amount: 10_000, count: 4 });
      expect(res.byCategory).toEqual([{ name: 'Malzeme ve hammadde', amount: 6_500, count: 2, sharePct: 65 }, { name: 'Diğer', amount: 3_500, count: 2, sharePct: 35 }]);
      // Büyük/küçük harf ve boşluk farkı aynı açıklamadır.
      expect(res.byDescription.map((d: any) => [d.name.toLocaleLowerCase('tr'), d.amount, d.count, d.categories, d.sharePct])).toEqual([
        ['su damacana', 6_000, 2, ['Diğer', 'Malzeme ve hammadde'], 60],
        ['ekmek', 2_500, 1, ['Malzeme ve hammadde'], 25],
        ['açıklama yok', 1_500, 1, ['Diğer'], 15],
      ]);

      const file = await api(A).get('/finance/reports/closing-expenses/export').query({ ...q, format: 'xlsx' }).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      const zip = unzipSync(new Uint8Array(file.body as Buffer));
      const sheet = (n: number) => [...Buffer.from(zip[`xl/worksheets/sheet${n}.xml`]).toString('utf8').matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) => [...r[1].matchAll(/<(?:t|v)(?: [^>]*)?>(.*?)<\/(?:t|v)>/gs)].map((c) => c[1]));
      const rows = sheet(1);
      // Ekrandaki iki toplam da dosyada.
      expect(sheet(2)).toEqual([['Kategori', 'Tutar (TL)', 'Kayıt sayısı', 'Pay (%)'], ['Malzeme ve hammadde', '65', '2', '65'], ['Diğer', '35', '2', '35'], ['Toplam', '100', '4', '100']]);
      expect(sheet(3).map((r) => r.slice(-3))).toEqual([['Tutar (TL)', 'Kayıt sayısı', 'Pay (%)'], ['60', '2', '60'], ['25', '1', '25'], ['15', '1', '15'], ['100', '4', '100']]);
      expect(sheet(3)[3].slice(0, 2)).toEqual(['Açıklama yok', 'Diğer']);
      expect(rows[0]).toEqual(expect.arrayContaining(['Kategori', 'Açıklama', 'Tutar (TL)']));
      expect(rows).toHaveLength(5);
      expect(rows[1]).toEqual(expect.arrayContaining([older, 'Malzeme ve hammadde', '40']));

      const span = (from: string) => api(A).get('/finance/reports/closing-expenses').query({ from, to: D0 });
      expect((await span(istDay(365)).expect(200)).body.total.count).toBeGreaterThanOrEqual(4);
      expect((await span(istDay(366)).expect(400)).body.message).toContain('366');
    });

    it('tahmini kâr: ciro - gider - sabit maliyet - personel maliyeti; muhasebe olmadığı yazılır', async () => {
      const res = await api(A).get('/finance/reports/profit').query({ ...range(D3), groupBy: 'day' }).expect(200);
      expect(res.body.rows).toHaveLength(1);
      // Ödenen ekmek (1.600) gider satırında değil, sabit maliyet satırında sayılır.
      expect(res.body.rows[0]).toMatchObject({
        key: D3,
        revenue: 96_000,
        expenses: 33_000,
        fixedCosts: 1_600,
        staffCost: 0,
        otherPayments: 30_000,
        otherCollections: 10_000,
        profit: 41_400,
        hasManualRevenue: true,
      });
      expect(res.body.staffCostStatus).toBe('OK');
      expect(res.body.disclaimer).toContain('Muhasebe kaydı');
      // Bekleyen sabit maliyet de (D1 ekmek 1.500) beklenen tutarıyla düşülür; atlanan (D2) düşülmez.
      const three = await api(A).get('/finance/reports/profit').query({ from: D3, to: D1, groupBy: 'day' }).expect(200);
      expect(three.body.rows.map((r: any) => r.fixedCosts)).toEqual([1_600, 0, 1_500]);
      expect(three.body.pendingFixedCosts).toBe(1_500);
      const month = await api(A).get('/finance/reports/profit').query({ from: D3, to: D1, groupBy: 'month' }).expect(200);
      expect(month.body.total).toMatchObject({ revenue: 182_000, fixedCosts: 3_100 });
      // Personel maliyetini görme yetkisi olmayan için satır boş kalır.
      const lead = await api(bm).get('/finance/reports/profit').query({ ...range(D3), groupBy: 'day' }).expect(200);
      expect(['OK', 'PARTIAL', 'NO_PERMISSION']).toContain(lead.body.staffCostStatus);
      if (lead.body.staffCostStatus === 'NO_PERMISSION') expect(lead.body.rows[0].staffCost).toBeNull();
      await api(sl).get('/finance/reports/profit').expect(403);
    });

    it('raporlar CSV ve Excel olarak iner', async () => {
      const daily = await api(A).get('/finance/reports/daily/export').query({ from: D3, to: D1, format: 'csv' }).expect(200);
      expect(daily.headers['content-disposition']).toContain(`gunluk-ozet-${D3}_${D1}.csv`);
      expect(daily.text).toContain('Ciro kaynağı');
      expect(daily.text.trim().split('\n')).toHaveLength(7);
      const profit = await api(A).get('/finance/reports/profit/export').query({ from: D3, to: D1, format: 'csv' }).expect(200);
      expect(profit.text).toContain('Tahmini kâr (TL)');
      const xlsx = await api(A).get('/finance/reports/profit/export').query({ from: D3, to: D1, format: 'xlsx' }).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
      const logs = await auditActions('report.exported');
      expect(logs.map((l) => l.entityId)).toEqual(expect.arrayContaining(['finance-daily', 'finance-profit', 'finance-closing-expenses', 'finance-other-payments', 'finance-expenses']));
      await api(sl).get('/finance/reports/daily/export').expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('hesaplar arası ayrım ve veri dışa aktarımı', () => {
    it('başka hesap bu hesabın hiçbir kaydını göremez ve değiştiremez', async () => {
      await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
      const b = (path: string) => api(B, B).get(path);
      expect((await b('/finance/expenses').query({ from: D3, to: D0 }).expect(200)).body.items).toEqual([]);
      expect((await b('/finance/recurring-costs').expect(200)).body.items).toEqual([]);
      expect((await b('/finance/recurring-costs/occurrences').expect(200)).body.items).toEqual([]);
      expect((await b('/finance/other-payments').query({ from: D3, to: D0 }).expect(200)).body.items).toEqual([]);
      expect((await b('/finance/manual-revenue').query({ from: D3, to: D0 }).expect(200)).body.items).toEqual([]);
      const list = await b('/finance/closings').query({ from: D3, to: D0 }).expect(200);
      expect(list.body.items.every((r: any) => r.status === 'NOT_ENTERED' && r.branchId === B.branchId)).toBe(true);
      expect((await b('/finance/reports/daily').query({ from: D3, to: D0 }).expect(200)).body.total).toMatchObject({ revenue: 0, expenses: 0 });

      // Bu hesabın kimlikleriyle doğrudan erişim: yok sayılır.
      const ids = await db.query(
        `SELECT (SELECT id FROM expenses WHERE account_id = $1 AND deleted_at IS NULL LIMIT 1) AS expense,
                (SELECT id FROM cash_closings WHERE account_id = $1 LIMIT 1) AS closing,
                (SELECT id FROM recurring_costs WHERE account_id = $1 LIMIT 1) AS cost,
                (SELECT id FROM recurring_cost_occurrences WHERE account_id = $1 AND status = 'PENDING' LIMIT 1) AS occurrence,
                (SELECT id FROM other_payments WHERE account_id = $1 AND deleted_at IS NULL LIMIT 1) AS other,
                (SELECT id FROM finance_documents WHERE account_id = $1 LIMIT 1) AS document`,
        [A.accountId],
      );
      const x = ids.rows[0];
      for (const v of Object.values(x)) expect(v).toEqual(expect.any(String));
      await api(B, B).patch(`/finance/expenses/${x.expense}`).send({ amount: 1 }).expect(404);
      await api(B, B).delete(`/finance/expenses/${x.expense}`).expect(404);
      await api(B, B).get(`/finance/closings/${x.closing}`).expect(404);
      await api(B, B).post(`/finance/closings/${x.closing}/approve`).send({}).expect(404);
      await api(B, B).post(`/finance/closings/${x.closing}/reopen`).send({ reason: 'Başka hesap' }).expect(404);
      await api(B, B).delete(`/finance/closings/${x.closing}`).expect(404);
      await api(B, B).patch(`/finance/recurring-costs/${x.cost}`).send({ amount: 1 }).expect(404);
      await api(B, B).post(`/finance/recurring-costs/occurrences/${x.occurrence}/pay`).send({}).expect(404);
      await api(B, B).post(`/finance/other-payments/${x.other}/approve`).expect(404);
      await api(B, B).get(`/finance/documents/${x.document}`).expect(404);
      await api(B, B).get('/finance/closings/form').query({ branchId: A.branchId, businessDate: D1 }).expect(404);
      await api(B, B).get('/finance/categories').query({ businessId: A.businessId }).expect(404);
      await api(B, B).patch(`/finance/categories/${cat.Kira}`).send({ name: 'Ele geçirildi' }).expect(404);
      await api(B, B).patch(`/finance/payment-lines/${getirLineId}`).send({ name: 'Ele geçirildi' }).expect(404);
      await api(B, B).put(`/finance/branch-settings/${A.branchId}`).send({ closingRequired: false }).expect(404);
      // Başka hesabın şubesine ve kategorisine kayıt yazılamaz.
      const own = await api(B, B).get('/finance/categories').query({ businessId: B.businessId }).expect(200);
      await api(B, B)
        .post('/finance/expenses')
        .send({ branchId: A.branchId, categoryId: own.body.items[0].id, businessDate: D1, amount: 100, paymentMethod: 'CASH' })
        .expect(404);
      await api(B, B)
        .post('/finance/expenses')
        .send({ branchId: B.branchId, categoryId: cat.Kira, businessDate: D1, amount: 100, paymentMethod: 'CASH' })
        .expect(400);
      await api(B, B)
        .put('/finance/closings')
        .send({ branchId: B.branchId, businessDate: D1, openingFloat: 0, countedCash: 100, carryOver: 0, lines: [{ lineId: line.CARD, declared: 5 }] })
        .expect(400);
      // Bu hesabın kayıtları yerinde.
      expect((await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body.items.find((c: any) => c.id === cat.Kira).name).toBe('Kira');
    });

    it('hesap verisi dışa aktarımında gider ve kasa kayıtları yer alır; dosya yolu sızmaz', async () => {
      const res = await api(A).get('/account/export').expect(200);
      const f = res.body.finance;
      expect(f).toBeDefined();
      expect(f.expenseCategories).toHaveLength(13);
      expect(f.expenses.length).toBeGreaterThanOrEqual(6);
      expect(f.recurringCosts).toHaveLength(3);
      expect(f.recurringCostOccurrences.length).toBeGreaterThan(40);
      expect(f.otherPayments.length).toBeGreaterThanOrEqual(2);
      expect(f.closingPaymentLines).toHaveLength(6);
      expect(f.cashClosings.length).toBeGreaterThanOrEqual(3);
      expect(f.cashClosings[0].lines.length).toBeGreaterThan(0);
      expect(f.manualRevenues.length).toBeGreaterThanOrEqual(2);
      expect(f.branchSettings).toHaveLength(2);
      expect(f.closingReminders).toHaveLength(1);
      expect(f.documents).toHaveLength(1);
      expect(JSON.stringify(f.documents)).not.toContain('storageKey');
      const other = await api(B, B).get('/account/export').expect(200);
      expect(other.body.finance.expenses).toEqual([]);
      expect(other.body.finance.cashClosings).toEqual([]);
    });
  });
});
