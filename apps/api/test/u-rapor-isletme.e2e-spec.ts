/**
 * Üstünlük turu (u-rapor-isletme): aylık ciro bütçesi (yetki, gerçekleşen,
 * Excel içe/dışa aktarma, sapma uyarısı ayda bir kez, hesaplar arası
 * ayrım), rapor aboneliğinde bütçe ve müşteri uygulaması bölümleri,
 * personel indiriminde kişi başı aylık limit (satış ekranında zorlanır).
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { SalesBudgetsService } from '../src/sales/budgets.service';
import { eskiBirimDegisimi } from './birim-kit';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const zeros = () => Array.from({ length: 12 }, () => 0);

describe('u-rapor-isletme: aylık bütçe, abonelik bölümleri, personel indirimi limiti', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let staff: Person;
  const kit = posKit(() => app, () => A);
  const { api, invite } = kit;
  // Dünün ayı.
  const yesterday = istDay(new Date(Date.now() - DAY));
  const Y = Number(yesterday.slice(0, 4));
  const M = Number(yesterday.slice(5, 7));

  async function pushSales(branchId: string, sales: object[]) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${randomUUID().slice(0, 4)}`, kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key.body.key}`).send({ sales }).expect(200);
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Bütçe Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    // Dün Merkez'de 1.500 TL net (2.000 satış − 500 iade).
    const at = new Date(`${yesterday}T12:00:00+03:00`).toISOString();
    await pushSales(A.branchId, [
      { externalId: 'b1', soldAt: at, total: 2_000 },
      { externalId: 'b2', soldAt: at, total: 500, type: 'RETURN' },
    ]);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('aylık ciro bütçesi', () => {
    it('girme yetkisi ve doğrulama', async () => {
      const months = zeros();
      months[M - 1] = 3_000;
      const body = { year: Y, rows: [{ branchId: A.branchId, months }] };
      await api(mgr).put('/sales-targets/budgets').send(body).expect(403);
      await api(staff).put('/sales-targets/budgets').send(body).expect(403);
      await api(staff).get('/sales-targets/budgets').query({ year: Y }).expect(403);
      await api(A).put('/sales-targets/budgets').send({ ...body, rows: [{ branchId: A.branchId, months: [1, 2] }] }).expect(400);
      await api(A).put('/sales-targets/budgets').send({ ...body, rows: [{ branchId: A.branchId, months: months.map(() => -1) }] }).expect(400);
      await api(A).put('/sales-targets/budgets').send({ ...body, alertThresholdPct: 0 }).expect(400);
      await api(A).get('/sales-targets/budgets').query({ year: 1500 }).expect(400);
      // Başka hesabın şubesi bulunamaz; hiçbir şey yazılmaz.
      await api(B, B).put('/sales-targets/budgets').send(body).expect(400);
      expect((await db.query('SELECT count(*)::int AS n FROM branch_revenue_budgets WHERE account_id IN ($1, $2)', [A.accountId, B.accountId])).rows[0].n).toBe(0);
      expect((await api(A).put('/sales-targets/budgets').send({ ...body, alertThresholdPct: 80 }).expect(200)).body.changed).toBe(1);
      // Aynısı yeniden: değişiklik yok.
      expect((await api(A).put('/sales-targets/budgets').send({ ...body, alertThresholdPct: 80 }).expect(200)).body.changed).toBe(0);
    });

    it('yıl görünümü: gerçekleşen, ilerleme, geçen yıl; yetkiye göre şubeler', async () => {
      const own = (await api(A).get('/sales-targets/budgets').query({ year: Y }).expect(200)).body;
      const merkez = own.branches.find((b: any) => b.branchId === A.branchId);
      expect(merkez.canManage).toBe(true);
      expect(merkez.alertThresholdPct).toBe(80);
      expect(merkez.months[M - 1]).toMatchObject({ budget: 300_000, actual: 150_000, progressPct: 50 });
      expect(merkez.year).toMatchObject({ budget: 300_000, actual: 150_000 });
      expect(own.total).toMatchObject({ budget: 300_000, actual: 150_000, progressPct: 50 });
      expect(own.branches.find((b: any) => b.branchId === kadikoyId).months[M - 1].budget).toBeNull();
      // Geçen yılın görünümünde bu satış "geçen yıl" sütunundadır.
      const next = (await api(A).get('/sales-targets/budgets').query({ year: Y + 1 }).expect(200)).body;
      expect(next.branches.find((b: any) => b.branchId === A.branchId).months[M - 1]).toMatchObject({ budget: null, actual: 0, lastYear: 150_000 });
      // Şube müdürü yalnız kendi şubesini görür, değiştiremez.
      const m = (await api(mgr).get('/sales-targets/budgets').query({ year: Y }).expect(200)).body;
      expect(m.branches.map((b: any) => b.branchId)).toEqual([A.branchId]);
      expect(m.canManage).toBe(false);
      // Başka hesap bu bütçeyi görmez.
      const other = (await api(B, B).get('/sales-targets/budgets').query({ year: Y }).expect(200)).body;
      expect(other.total.budget).toBe(0);
    });

    it('Excel: dışa aktarma, önizlemeli içe aktarma; hatalı satırda hiçbir şey yazılmaz', async () => {
      const ex = await api(A).get('/sales-targets/budgets/export').query({ year: Y }).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(ex.headers['content-type']).toContain('spreadsheetml');
      expect(ex.headers['content-disposition']).toContain(`ciro-butcesi-${Y}.xlsx`);
      expect((ex.body as Buffer).subarray(0, 2).toString()).toBe('PK');

      const header = ['İşletme', 'Şube', 'Şube kimliği', 'Ocak (TL)', 'Şubat (TL)', 'Mart (TL)', 'Nisan (TL)', 'Mayıs (TL)', 'Haziran (TL)', 'Temmuz (TL)', 'Ağustos (TL)', 'Eylül (TL)', 'Ekim (TL)', 'Kasım (TL)', 'Aralık (TL)'];
      const row = (name: string, v: number | string) => ['', name, '', ...zeros().map(() => v)];
      const bad = { year: Y, rows: [header, row('Kadıköy', '10.000'), row('Yok', 1)], fileName: 'butce.xlsx' };
      const pv = (await api(A).post('/sales-targets/budgets/import').send({ ...bad, dryRun: true }).expect(200)).body;
      expect(pv).toMatchObject({ applied: false, summary: { created: 1, changed: 0, errors: 1 } });
      await api(A).post('/sales-targets/budgets/import').send(bad).expect(400);
      expect((await db.query('SELECT count(*)::int AS n FROM branch_revenue_budgets WHERE branch_id = $1', [kadikoyId])).rows[0].n).toBe(0);
      await api(mgr).post('/sales-targets/budgets/import').send({ ...bad, dryRun: true }).expect(403);
      await api(A).post('/sales-targets/budgets/import').send({ year: Y, rows: [['Şube', 'Ocak']] }).expect(400);
      const ok = (await api(A).post('/sales-targets/budgets/import').send({ year: Y, rows: [header, row('Kadıköy', '10.000')] }).expect(200)).body;
      expect(ok).toMatchObject({ applied: true, summary: { created: 1 } });
      expect((await db.query('SELECT count(*)::int AS n, sum(amount)::bigint AS s FROM branch_revenue_budgets WHERE branch_id = $1', [kadikoyId])).rows[0]).toEqual({ n: 12, s: '12000000' });
      const audits = (await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'sales.budgets_%'`, [A.accountId])).rows.map((r: any) => r.action);
      expect(audits).toEqual(expect.arrayContaining(['sales.budgets_saved', 'sales.budgets_imported']));
    });

    it('sapma uyarısı: ilk haftadan sonra geride kalan şubeye ayda bir kez', async () => {
      const svc = app.get(SalesBudgetsService);
      // Bu ayın 10'u öğle; satış yok, bütçe 100.000 TL → geride.
      const now = new Date();
      const local = istDay(now);
      const at = Number(local.slice(8, 10)) >= 10 ? now : new Date(`${local.slice(0, 8)}10T12:00:00+03:00`);
      const y = Number(istDay(at).slice(0, 4));
      const mo = Number(istDay(at).slice(5, 7));
      const months = zeros();
      months[mo - 1] = 100_000;
      await api(A).put('/sales-targets/budgets').send({ year: y, rows: [{ branchId: kadikoyId, months }] }).expect(200);
      const first = (await svc.runBudgetChecks(at)).filter((r) => r.accountId === A.accountId && r.branchId === kadikoyId);
      expect(first).toHaveLength(1);
      expect(first[0].notified).toBeGreaterThan(0);
      const n = (await db.query(`SELECT title, link FROM notifications WHERE account_id = $1 AND kind = 'SALES_BUDGET_BEHIND'`, [A.accountId])).rows;
      const k = n.filter((r: any) => r.title.startsWith('Kadıköy:'));
      expect(k.length).toBeGreaterThan(0);
      expect(k[0].title).toContain('bütçenin gerisinde');
      expect(k[0].link).toBe(`/panel/satislar?butceYili=${y}`);
      // İkinci kez gitmez.
      expect((await svc.runBudgetChecks(at)).filter((r) => r.accountId === A.accountId && r.branchId === kadikoyId)).toHaveLength(0);
      // Tutar değişince o ayın uyarısı yeniden kurulur.
      months[mo - 1] = 120_000;
      await api(A).put('/sales-targets/budgets').send({ year: y, rows: [{ branchId: kadikoyId, months }] }).expect(200);
      expect((await svc.runBudgetChecks(at)).filter((r) => r.accountId === A.accountId && r.branchId === kadikoyId)).toHaveLength(1);
    });
  });

  describe('bütçede para birimi', () => {
    const budgets = async () => (await api(B, B).get('/sales-targets/budgets').query({ year: Y }).expect(200)).body;

    it('gerçekleşen yalnız işletmenin biriminden sayılır; başka birimde satış ayrıca söylenir', async () => {
      const at = new Date(`${yesterday}T12:00:00+03:00`).toISOString();
      const src = await api(B, B).post('/sales-sources').send({ businessId: B.businessId, name: 'Kasa', kind: 'API' }).expect(201);
      const key = (await api(B, B).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: B.branchId, name: 'Kasa 1' }).expect(201)).body.key;
      const push = (externalId: string, total: number) => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales: [{ externalId, soldAt: at, total }] }).expect(200);
      await push('lira', 110);
      const months = zeros();
      months[M - 1] = 100;
      await api(B, B).put('/sales-targets/budgets').send({ year: Y, rows: [{ branchId: B.branchId, months }] }).expect(200);
      expect(await budgets()).toMatchObject({ currency: 'TRY', branches: [{ currency: 'TRY', otherCurrencies: [] }] });

      await eskiBirimDegisimi(B.businessId, 'USD');
      await push('dolar', 60);
      const v = await budgets();
      expect(v.branches[0]).toMatchObject({ currency: 'USD', otherCurrencies: ['TRY'], year: { actual: 6_000, budget: 10_000 } });
      expect(v.branches[0].months[M - 1]).toMatchObject({ actual: 6_000, progressPct: 60 });
      expect(v).toMatchObject({ currency: 'USD', total: { actual: 6_000 } });
    });

    it('farklı birimli şubeler tek toplamda birleşmez', async () => {
      const other = (await api(B, B).post('/businesses').send({ name: 'Lira İşletmesi' }).expect(201)).body;
      const branch = (await api(B, B).post('/branches').send({ businessId: other.id, name: 'Lira Şubesi' }).expect(201)).body.id;
      const months = zeros();
      months[M - 1] = 500;
      await api(B, B).put('/sales-targets/budgets').send({ year: Y, rows: [{ branchId: branch, months }] }).expect(200);
      const v = await budgets();
      expect(v).toMatchObject({ currency: null, total: { budget: null, actual: null, progressPct: null } });
      expect(v.totals[M - 1]).toMatchObject({ budget: null, actual: null, lastYear: null, progressPct: null });
      expect(v.currencyTotals.map((c: any) => [c.currency, c.total.budget, c.total.actual])).toEqual([['TRY', 50_000, 0], ['USD', 10_000, 6_000]]);
    });

    it('gerilik bildirimi işletmenin birimini yazar', async () => {
      const svc = app.get(SalesBudgetsService);
      const local = istDay(new Date());
      const at = Number(local.slice(8, 10)) >= 10 ? new Date() : new Date(`${local.slice(0, 8)}10T12:00:00+03:00`);
      const months = zeros();
      months[Number(istDay(at).slice(5, 7)) - 1] = 100_000;
      await api(B, B).put('/sales-targets/budgets').send({ year: Number(istDay(at).slice(0, 4)), rows: [{ branchId: B.branchId, months }] }).expect(200);
      expect((await svc.runBudgetChecks(at)).filter((r) => r.branchId === B.branchId)).toHaveLength(1);
      const { rows } = await db.query(`SELECT body FROM notifications WHERE account_id = $1 AND kind = 'SALES_BUDGET_BEHIND' AND entity_id = $2`, [B.accountId, B.branchId]);
      expect(rows[0].body).toContain('100.000 USD');
      expect(rows[0].body).not.toContain(' TL');
    });
  });

  describe('rapor aboneliği bölümleri', () => {
    it('katalogda bütçe ve müşteri uygulaması; önizlemede bütçe ilerlemesi', async () => {
      const cat = (await api(A).get('/report-subscriptions/catalog').expect(200)).body;
      expect(cat.sections.map((s: any) => s.key)).toEqual(expect.arrayContaining(['budget', 'mobile']));
      // Gönderim saati geçtiyse önizleme bugünü, geçmediyse dünü özetler: ayın ilk günü bütçe iki ayda da olmalı.
      const days = [yesterday, istDay(new Date())];
      for (const year of new Set(days.map((d) => d.slice(0, 4)))) {
        const months = zeros();
        for (const d of days) if (d.startsWith(year)) months[Number(d.slice(5, 7)) - 1] = 3_000;
        await api(A).put('/sales-targets/budgets').send({ year: Number(year), rows: [{ branchId: A.branchId, months }] }).expect(200);
      }
      const res = await api(A)
        .post('/report-subscriptions/preview')
        .send({ name: 'İşletme özeti', sections: ['budget', 'mobile'], frequency: 'DAILY', sendHour: 8, memberIds: [], emails: ['merkez@example.com'] });
      expect([res.status, res.body.message]).toEqual([200, undefined]);
      expect(res.body.text).toContain('AYLIK BÜTÇE İLERLEMESİ');
      expect(res.body.text).toContain('Merkez');
      expect(res.body.text).toContain('MÜŞTERİ UYGULAMASI');
      expect(res.body.html).toContain('Aylık bütçe ilerlemesi');
    });
  });

  describe('personel indirimi aylık limiti', () => {
    let deviceToken: string;
    let sC: string;
    let staffMethod: string;
    let tostId: string;
    let kebapId: string;
    let waiter: Person;
    let cashier: Person;
    let manager: Person;
    const C = () => kit.terminal(deviceToken, sC);
    const pin = () => ({ staffMembershipId: waiter.membershipId, staffPin: '2468' });
    async function ticketWith(id: string, quantity: number, extra?: string) {
      let tk = (await C().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      tk = (await kit.cmd(C(), tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
      if (extra) tk = (await kit.cmd(C(), tk, { type: 'ADD_ITEM', menuItemId: extra, quantity: 1 })).ticket;
      return (await C().post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    }
    const payStaff = (t: any, status?: number) => kit.cmd(C(), t, { type: 'PAY', paymentMethodId: staffMethod, mode: 'ITEMS', lines: [{ lineId: t.lines.find((l: any) => l.name === 'Tost').id }], ...pin() }, status);
    const walletRow = async () => (await api(A).get('/pos-admin/staff-points/wallets').query({ businessId: A.businessId }).expect(200)).body.items.find((w: any) => w.membershipId === waiter.membershipId);

    beforeAll(async () => {
      await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
      cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ece Kasiyer');
      waiter = await invite('Personel', [{ branchId: A.branchId }], 'Can Garson');
      manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
      for (const [p, code] of [[cashier, '1357'], [waiter, '2468'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin: code }).expect(200);
      tostId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tost', price: 6_000, taxRateBp: 1000 }).expect(201)).body.id;
      kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
      await api(A).put(`/pos-admin/staff-points/items/${tostId}`).send({ staffAllowed: true, staffPoints: 10 }).expect(200);
      staffMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'STAFF_POINTS', name: 'Personel puanı' }).expect(201)).body.id;
      deviceToken = (await kit.pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
      sC = await kit.login(deviceToken, cashier.membershipId, '1357');
      await api(A).post(`/pos-admin/staff-points/wallets/${waiter.membershipId}/grant`).send({ businessId: A.businessId, points: 1_000, note: 'Aylık puan' }).expect(200);
    });

    it('limit girilir, doğrulanır, yetkisiz değiştiremez; işlem kaydı', async () => {
      await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 0, monthlyLimit: -1 }).expect(400);
      await kit.api(cashier).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 0, monthlyLimit: 100 }).expect(403);
      await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 0, monthlyLimit: 100 }).expect(200);
      expect(await walletRow()).toMatchObject({ monthlyLimit: 10_000, monthUsed: 0, monthLeft: 10_000, monthLevel: 'OK' });
      // Limit verilmeden yapılan güncelleme limiti silmez.
      await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 0 }).expect(200);
      expect((await walletRow()).monthlyLimit).toBe(10_000);
      const a = (await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.staff_monthly_limit_set'`, [A.accountId])).rows[0].n;
      expect(a).toBe(1);
    });

    it('satış ekranında zorlanır: limiti aşan ödeme 422, geri alınınca yer açılır, limit kaldırılınca serbest', async () => {
      // Adisyonda kebap (nakit ödenecek) kaldığı için açık kalır; puan ödemesi silinebilir.
      const t1 = await ticketWith(tostId, 1, kebapId);
      const r1 = await payStaff(t1);
      expect(await walletRow()).toMatchObject({ monthUsed: 6_000, monthLeft: 4_000, monthLevel: 'OK' });
      const t2 = await ticketWith(tostId, 1);
      const refused = await payStaff(t2, 422);
      expect(refused).toMatchObject({ code: 'STAFF_MONTHLY_LIMIT', limit: 10_000, used: 6_000, left: 4_000 });
      expect(refused.message).toContain('Can Garson');
      // İlk ödeme silinince kullanım düşer, ikinci ödeme geçer.
      const pay = r1.ticket.payments.find((p: any) => p.kind === 'STAFF_POINTS');
      await kit.cmd(C(), r1.ticket, { type: 'PAYMENT_VOID', paymentId: pay.id, reason: 'Yanlış yöntem', approval: { membershipId: manager.membershipId, pin: '8642' } });
      expect((await walletRow()).monthUsed).toBe(0);
      await payStaff(t2);
      expect(await walletRow()).toMatchObject({ monthUsed: 6_000, monthLevel: 'OK' });
      // Limit 70 TL: kullanım %85 → yaklaşıyor uyarısı.
      await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 0, monthlyLimit: 70 }).expect(200);
      expect(await walletRow()).toMatchObject({ monthLevel: 'NEAR', monthPct: 85.7 });
      // Limit kaldırılınca sınır yok.
      await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 0, monthlyLimit: null }).expect(200);
      await payStaff(await ticketWith(tostId, 2));
      expect(await walletRow()).toMatchObject({ monthlyLimit: null, monthLevel: 'NONE', monthLeft: null });
    });

    it('personel kendi ekranında aylık limiti görür', async () => {
      await api(A).put(`/pos-admin/staff-points/wallets/${waiter.membershipId}`).send({ businessId: A.businessId, dailyPoints: 0, monthlyLimit: 200 }).expect(200);
      const me = (await kit.api(waiter).get('/me/staff-points').query({ businessId: A.businessId }).expect(200)).body;
      expect(me).toMatchObject({ monthlyLimit: 20_000, monthUsed: 18_000, monthLeft: 2_000, monthLevel: 'NEAR' });
    });
  });
  describe('izinde planlanan ile gerçekleşen (52)', () => {
    it('izin günlerinde giriş kaydı fark olarak görünür; saatlik ve ileri tarihli izinde yok', async () => {
      const p = await invite('Personel', [{ branchId: A.branchId }], 'İzinli Kişi');
      const day = (offset: number) => istDay(new Date(Date.now() + offset * DAY));
      // Üç günlük (dün dahil geçmiş) izin; izinliyken bir gün 3,5 saat çalıştı.
      const leave = (await api(A).post('/leaves/assign').send({ membershipId: p.membershipId, type: 'EXCUSE', startDate: day(-3), endDate: day(-1), workDays: 3, shifts: 'keep' }).expect(201)).body;
      const future = (await api(A).post('/leaves/assign').send({ membershipId: p.membershipId, type: 'EXCUSE', startDate: day(5), endDate: day(6), shifts: 'keep' }).expect(201)).body;
      const inAt = new Date(`${day(-2)}T09:00:00+03:00`);
      await db.query(
        `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $4, $4)`,
        [A.accountId, A.branchId, p.membershipId, inAt.toISOString().replace('T', ' ').replace('Z', ''), new Date(inAt.getTime() + 210 * 60_000).toISOString().replace('T', ' ').replace('Z', '')],
      );
      const list = (await api(A).get('/leaves').query({ from: day(-10), to: day(10) }).expect(200)).body;
      expect(list.find((l: any) => l.id === leave.id).actual).toEqual({ plannedDays: 3, elapsedDays: 3, workedDays: 1, workedMinutes: 210, actualDays: 2, diffDays: -1 });
      expect(list.find((l: any) => l.id === future.id).actual).toBeNull();
      // İzin onay yetkisi olmayan liste ucuna giremez.
      await api(staff).get('/leaves').query({ from: day(-10), to: day(10) }).expect(403);
    });
  });
});
