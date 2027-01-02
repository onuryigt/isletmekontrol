/**
 * Genel bakışın yeni bölümleri (cila 3): saatlik ciro, bu saate kadar
 * beklenen ciro, şu an içeride ve "Dikkat isteyenler" akışı; yetki
 * kapsamı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('genel bakış: saatlik ciro, şu an içeride, dikkat isteyenler', () => {
  let app: INestApplication;
  let owner: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person; // Merkez şube müdürü
  let ali: Person; // Merkez personeli
  let cem: Person; // Kadıköy personeli
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D = istDay(1);
  const D7 = istDay(8);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('bugun'), roleId: role.id, units }).expect(201);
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
      .send({ sales: sales.map((s) => ({ externalId: `t${++saleNo}`, ...s })) })
      .expect(200);
  }

  beforeAll(async () => {
    app = await createTestApp();
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    A = await signup(app, 'Şu An Kafe');
    B = await signup(app, 'Başka Kafe');
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
  });
  afterAll(async () => {
    await owner.end();
    await app.close();
  });

  describe('saatlik ciro ve beklenen', () => {
    beforeAll(async () => {
      await pushSales(A.branchId, [
        { soldAt: ist(D, '09:15'), total: 100 },
        { soldAt: ist(D, '09:45'), total: 50 },
        { soldAt: ist(D, '13:10'), total: 300 },
        { soldAt: ist(D, '13:20'), total: 20, type: 'RETURN' },
        { soldAt: ist(D, '14:00'), total: 999, status: 'CANCELLED' },
        { soldAt: ist(D7, '09:30'), total: 80 },
      ]);
      await pushSales(kadikoyId, [{ soldAt: ist(D, '13:30'), total: 40 }]);
    });

    it('seçilen gün ve geçen haftanın aynı günü saat saat; iade düşülür, iptal sayılmaz', async () => {
      const res = await api(A).get(`/overview/daily?day=${D}`).expect(200);
      const h = res.body.sales.hourly;
      expect(h.day).toHaveLength(24);
      expect(h.day[9]).toBe(15_000);
      expect(h.day[13]).toBe(32_000);
      expect(h.day[14]).toBe(0);
      expect(h.lastWeek[9]).toBe(8_000);
      expect(h.currentHour).toBeNull();
      expect(h.day.reduce((a: number, v: number) => a + v, 0)).toBe(res.body.sales.total.day.net);
    });

    it('şube süzgeci saatlik ciroya da uygulanır', async () => {
      const res = await api(A).get(`/overview/daily?day=${D}&branchId=${kadikoyId}`).expect(200);
      expect(res.body.sales.hourly.day[13]).toBe(4_000);
      expect(res.body.sales.hourly.day[9]).toBe(0);
    });

    it('bugün seçiliyse saat ve bu saate kadar beklenen ciro gelir', async () => {
      await api(A)
        .put(`/sales-targets/${A.branchId}`)
        .send({ dailyAmounts: [1000, 1000, 1000, 1000, 1000, 1000, 1000], openHour: 0, closeHour: 24 })
        .expect(200);
      const res = await api(A).get('/overview/daily').expect(200);
      expect(res.body.isToday).toBe(true);
      expect(res.body.sales.hourly.currentHour).toEqual(expect.any(Number));
      const t = res.body.target;
      expect(t.target).toBe(100_000);
      expect(t.expectedNow).toBeGreaterThanOrEqual(0);
      expect(t.expectedNow).toBeLessThanOrEqual(100_000);
      expect(t.branches[0].expectedNow).toBe(t.expectedNow);
      // Geçmiş günde "bu saat" yoktur.
      const past = await api(A).get(`/overview/daily?day=${D}`).expect(200);
      expect(past.body.target.expectedNow).toBeNull();
      expect(past.body.target.branches[0].expectedNow).toBeNull();
    });
  });

  describe('şu an içeride ve dikkat isteyenler', () => {
    let missingId: string;

    beforeAll(async () => {
      const now = Date.now();
      // Ali içeride ve molada (mola sınırı 15 dk, 40 dk önce başladı): mola aşımı.
      const rec = await api(A).post('/attendance').send({ membershipId: ali.membershipId, branchId: A.branchId, clockInAt: new Date(now - 2 * HOUR).toISOString() }).expect(201);
      await owner.query(
        `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, limit_minutes, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, 15, now())`,
        [A.accountId, rec.body.id, ali.membershipId, new Date(now - 40 * 60_000)],
      );
      // Cem 20 saat önce giriş yapmış, çıkış yok: içeride sayılmaz, çıkışı unutulmuş görünür.
      const old = await api(A).post('/attendance').send({ membershipId: cem.membershipId, branchId: kadikoyId, clockInAt: new Date(now - 20 * HOUR).toISOString() }).expect(201);
      missingId = old.body.id;
      // Kadıköy'de yarın başlayan açık vardiya; Merkez'de bir hafta sonrası (akışa girmez).
      await api(A).post('/open-shifts').send({ branchId: kadikoyId, startsAt: new Date(now + 20 * HOUR).toISOString(), endsAt: new Date(now + 26 * HOUR).toISOString() }).expect(201);
      await api(A).post('/open-shifts').send({ branchId: A.branchId, startsAt: new Date(now + 7 * DAY).toISOString(), endsAt: new Date(now + 7 * DAY + 6 * HOUR).toISOString() }).expect(201);
      // Bugünün gün içi uyarısı: Merkez ciro gerisinde.
      await owner.query(
        `INSERT INTO branch_sales_alerts (id, account_id, branch_id, day, kind, ref, net, expected) VALUES (gen_random_uuid(), $1, $2, $3::date, 'BEHIND_TARGET', '', 12000, 40000)`,
        [A.accountId, A.branchId, istDay(0)],
      );
      // Kör sayım: kasada 100 TL açık (Merkez).
      const tpl = await api(A)
        .post('/counts/templates')
        .send({ businessId: A.businessId, name: 'Kapanış', items: [{ kind: 'CASH', name: 'Kasa', openingAmount: 500, tolerance: 10 }] })
        .expect(201);
      await api(ali)
        .post('/counts')
        .send({ templateId: tpl.body.id, branchId: A.branchId, businessDate: istDay(0), entries: [{ itemId: tpl.body.items[0].id, counted: 400 }] })
        .expect(201);
      // İzin talebi.
      await api(ali).post('/leaves').send({ type: 'ANNUAL', startDate: istDay(-10), endDate: istDay(-11) }).expect(201);
    });

    it('hesap sahibi: içeride, molada ve bütün akış; kritik olan üstte', async () => {
      const res = await api(A).get('/overview/today').expect(200);
      expect(res.body.presence).toEqual({ inside: 1, onBreak: 1 });
      const items = res.body.attention.items;
      expect(items[0]).toMatchObject({ kind: 'COUNT_DIFF', severity: 'critical', branchId: A.branchId, data: expect.objectContaining({ cashDifference: -100, countedBy: 'Ali Merkez' }) });
      const kinds = items.map((i: any) => i.kind).sort();
      expect(kinds).toEqual(['BREAK_OVER', 'COUNT_DIFF', 'LEAVE_REQUESTS', 'MISSING_CLOCK_OUT', 'OPEN_SHIFT', 'SALES_BEHIND']);
      const byKind = Object.fromEntries(items.map((i: any) => [i.kind, i]));
      expect(byKind.MISSING_CLOCK_OUT).toMatchObject({ id: `clock-out:${missingId}`, branchId: kadikoyId, data: { personName: 'Cem Kadıköy' }, link: '/panel/giris-cikis' });
      expect(byKind.BREAK_OVER.data).toMatchObject({ personName: 'Ali Merkez', limitMinutes: 15 });
      expect(byKind.BREAK_OVER.data.overMinutes).toBeGreaterThanOrEqual(24);
      expect(byKind.OPEN_SHIFT).toMatchObject({ branchId: kadikoyId, data: expect.objectContaining({ count: 1, applicants: 0 }) });
      expect(byKind.SALES_BEHIND).toMatchObject({ severity: 'warning', data: { net: 12000, expected: 40000 } });
      expect(byKind.LEAVE_REQUESTS).toMatchObject({ severity: 'info', data: expect.objectContaining({ count: 1, personName: 'Ali Merkez' }) });
      expect(res.body.attention.total).toBe(items.length);
      const of = (id: string) => items.filter((i: any) => i.branchId === id);
      for (const id of [A.branchId, kadikoyId]) expect(res.body.attention.byBranch).toContainEqual({ branchId: id, count: of(id).length, critical: of(id).filter((i: any) => i.severity === 'critical').length });
      for (const i of items.slice(0, -1)) expect(['critical', 'warning']).toContain(i.severity);
    });

    it('şube süzgeci: yalnızca o şubenin satırları, izin talepleri düşer', async () => {
      const res = await api(A).get(`/overview/today?branchId=${kadikoyId}`).expect(200);
      expect(res.body.presence).toEqual({ inside: 0, onBreak: 0 });
      expect(res.body.attention.items.map((i: any) => i.kind).sort()).toEqual(['MISSING_CLOCK_OUT', 'OPEN_SHIFT']);
    });

    it('şube müdürü yalnızca kendi şubesinin satırlarını görür', async () => {
      const res = await api(mgr).get('/overview/today').expect(200);
      expect(res.body.presence).toEqual({ inside: 1, onBreak: 1 });
      const items = res.body.attention.items;
      for (const i of items) expect([A.branchId, null]).toContain(i.branchId);
      expect(items.map((i: any) => i.kind).sort()).toEqual(['BREAK_OVER', 'COUNT_DIFF', 'LEAVE_REQUESTS', 'SALES_BEHIND']);
    });

    it('çıkış yapılınca satır düşer', async () => {
      await api(A).patch(`/attendance/${missingId}`).send({ clockOutAt: new Date(Date.now() - 12 * HOUR).toISOString(), reason: 'Çıkışı unutmuş' }).expect(200);
      const res = await api(A).get('/overview/today').expect(200);
      expect(res.body.attention.items.map((i: any) => i.kind)).not.toContain('MISSING_CLOCK_OUT');
    });

    it('personel hiçbir bölümü almaz; başka hesap boş görür, şubeyi bulamaz', async () => {
      const staff = await api(ali).get('/overview/today').expect(200);
      expect(staff.body.presence).toBeNull();
      expect(staff.body.attention).toEqual({ items: [], total: 0, byBranch: [] });
      const other = await api(B, B).get('/overview/today').expect(200);
      expect(other.body.presence).toEqual({ inside: 0, onBreak: 0 });
      expect(other.body.attention.items).toEqual([]);
      await api(B, B).get(`/overview/today?branchId=${A.branchId}`).expect(404);
    });
  });
});
