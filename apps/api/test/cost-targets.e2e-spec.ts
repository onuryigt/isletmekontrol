/**
 * Faz 9: haftalık/aylık personel maliyeti raporu ve şube ciro hedefi
 * bildirimi; yetki kapsamı, CSV, hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { SalesTargetsService } from '../src/sales/targets.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();
/** Pazartesi başlangıçlı haftanın ilk günü. */
const mondayOf = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
};

interface Person {
  token: string;
  membershipId: string;
}

describe('personel maliyeti raporu ve ciro hedefi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let modaId: string;
  let mgr: Person;
  let ali: Person;
  let cem: Person;
  let payAll: Person;
  let kadikoyPay: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D = istDay(1);
  const D7 = istDay(8);
  const FROM = istDay(14);

  async function joinWithRole(roleId: string, units: object[], name: string): Promise<Person> {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('maliyet'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  async function invite(roleName: string, units: object[], name: string) {
    const roles = await api(A).get('/roles').expect(200);
    return joinWithRole(roles.body.find((r: any) => r.name === roleName).id, units, name);
  }
  async function pushSales(branchId: string, sales: object[]) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key.body.key}`).send({ sales }).expect(200);
  }
  const sale = (id: string, at: string, total: number, extra: object = {}) => ({ externalId: id, soldAt: at, total, ...extra });
  const work = (who: Person, branchId: string, day: string, from: string, to: string) =>
    api(A).post('/attendance').send({ membershipId: who.membershipId, branchId, clockInAt: ist(day, from), clockOutAt: ist(day, to) }).expect(201);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Maliyet Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    modaId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    ali = await invite('Personel', [{ branchId: A.branchId }], 'Ali Merkez');
    cem = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');

    const allRole = await api(A).post('/roles').send({ name: 'Muhasebe', permissions: [{ permission: 'PAYROLL_VIEW', scope: 'ACCOUNT' }] }).expect(201);
    payAll = await joinWithRole(allRole.body.id, [], 'Muhasebeci');
    const branchRole = await api(A)
      .post('/roles')
      .send({ name: 'Şube Maliyet', permissions: [{ permission: 'PAYROLL_VIEW', scope: 'BRANCH' }, { permission: 'SALES_VIEW', scope: 'BRANCH' }] })
      .expect(201);
    kadikoyPay = await joinWithRole(branchRole.body.id, [{ branchId: kadikoyId }], 'Kadıköy Maliyet');

    await api(A).post(`/payroll/members/${ali.membershipId}/rates`).send({ payType: 'HOURLY', amount: 150, effectiveFrom: istDay(60) }).expect(201);
    await api(A).post(`/payroll/members/${cem.membershipId}/rates`).send({ payType: 'HOURLY', amount: 100, effectiveFrom: istDay(60) }).expect(201);

    // Ali: D'de 8 saat, D7'de 4 saat (Merkez). Cem: D'de 5 saat (Kadıköy).
    await work(ali, A.branchId, D, '10:00', '18:00');
    await work(ali, A.branchId, D7, '12:00', '16:00');
    await work(cem, kadikoyId, D, '13:00', '18:00');

    // Merkez D: net 6000 TL. Moda D: 500 TL. Kadıköy: satış yok.
    await pushSales(A.branchId, [sale('M1', ist(D, '12:00'), 5000), sale('M2', ist(D, '13:00'), 1200), sale('M3', ist(D, '14:00'), 200, { type: 'RETURN' })]);
    await pushSales(modaId, [sale('O1', ist(D, '12:00'), 500)]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('personel maliyeti raporu', () => {
    const url = (extra = '') => `/reports/labor-cost?from=${FROM}&to=${D}${extra}`;

    it('hesap sahibi: şube ve kişi kırılımı, ciroya oran', async () => {
      const r = (await api(A).get(url()).expect(200)).body;
      expect(r).toMatchObject({ from: FROM, to: D, groupBy: 'week', salesVisible: true, hiddenPeople: 0 });
      expect(r.total).toMatchObject({ cost: 230_000, minutes: 17 * 60, net: 650_000 });
      // Oran: 2300 / 6500 TL.
      expect(r.total.ratio).toBe(Math.round((230_000 / 650_000) * 1000) / 10);
      const merkez = r.branches.find((b: any) => b.id === A.branchId);
      expect(merkez).toMatchObject({ cost: 180_000, minutes: 12 * 60, net: 600_000, ratio: 30 });
      expect(r.branches.find((b: any) => b.id === kadikoyId)).toMatchObject({ cost: 50_000, net: 0, ratio: null });
      expect(r.periods.length).toBeGreaterThanOrEqual(2);
      const week = r.periods.find((p: any) => p.key === mondayOf(D));
      expect(week.from <= D && week.to === D).toBe(true);
      expect(week.branches.find((b: any) => b.id === A.branchId).cost).toBe(120_000);
      const people = Object.fromEntries(r.people.map((p: any) => [p.personName, p]));
      expect(people['Ali Merkez']).toMatchObject({ cost: 180_000, minutes: 720, branchIds: [A.branchId] });
      expect(people['Cem Kadıköy']).toMatchObject({ cost: 50_000, minutes: 300 });
      expect(r.people.map((p: any) => p.personName)).toEqual(['Ali Merkez', 'Cem Kadıköy']);
      expect(r.missingRates).toEqual([]);
    });

    it('aylık kırılım aynı toplamı verir', async () => {
      const r = (await api(A).get(url('&groupBy=month')).expect(200)).body;
      expect(r.groupBy).toBe('month');
      expect(r.total.cost).toBe(230_000);
      expect(r.periods.reduce((a: number, p: any) => a + p.total.cost, 0)).toBe(230_000);
      expect(r.periods[0].key).toBe(FROM.slice(0, 7));
    });

    it('varsayılan aralık son 8 hafta', async () => {
      const r = (await api(A).get('/reports/labor-cost').expect(200)).body;
      expect(r.to).toBe(istDay(0));
      expect(r.periods).toHaveLength(8);
      expect(r.total.cost).toBe(230_000);
    });

    it('kişi süzgeci', async () => {
      const r = (await api(A).get(url(`&membershipId=${ali.membershipId}`)).expect(200)).body;
      expect(r.total.cost).toBe(180_000);
      expect(r.people.map((p: any) => p.personName)).toEqual(['Ali Merkez']);
    });

    it('ciroyu göremeyen: maliyet var, ciro ve oran yok', async () => {
      const r = (await api(payAll).get(url()).expect(200)).body;
      expect(r.salesVisible).toBe(false);
      expect(r.total).toMatchObject({ cost: 230_000, net: null, ratio: null });
      expect(r.branches.every((b: any) => b.net === null && b.ratio === null)).toBe(true);
    });

    it('şube kapsamlı yetkili yalnızca kendi şubesini ve kişilerini görür', async () => {
      const r = (await api(kadikoyPay).get(url()).expect(200)).body;
      expect(r.branches.map((b: any) => b.id)).toEqual([kadikoyId]);
      expect(r.total).toMatchObject({ cost: 50_000, net: 0 });
      expect(r.people.map((p: any) => p.personName)).toEqual(['Cem Kadıköy']);
      await api(kadikoyPay).get(url(`&branchId=${A.branchId}`)).expect(403);
      await api(kadikoyPay).get(url(`&membershipId=${ali.membershipId}`)).expect(403);
    });

    it('ücret izni olmayan göremez; başka hesap şubeyi bulamaz', async () => {
      await api(mgr).get(url()).expect(403);
      await api(ali).get(url()).expect(403);
      await api(B, B).get(url(`&branchId=${A.branchId}`)).expect(404);
      const own = (await api(B, B).get(url()).expect(200)).body;
      expect(own.total.cost).toBe(0);
    });

    it('geçersiz parametreler 400', async () => {
      await api(A).get(url('&groupBy=day')).expect(400);
      await api(A).get('/reports/labor-cost?from=2026-13-01').expect(400);
      await api(A).get(`/reports/labor-cost?from=${D}&to=${FROM}`).expect(400);
    });

    it('CSV: şube ve kişi satırları, dışa aktarma kaydı', async () => {
      const csv = await api(A).get(url('&format=csv')).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toContain(`personel-maliyeti_${FROM}_${D}.csv`);
      expect(csv.text).toContain('Personel maliyeti (TL);Planlanan saat');
      expect(csv.text).toContain(';Merkez;');
      expect(csv.text).toContain(';Toplam;');
      const people = await api(A).get(url('&format=csv&by=person')).expect(200);
      expect(people.text).toContain('Ali Merkez');
      expect(people.text).toContain('Cem Kadıköy');
      const logs = await api(A).get('/account/audit-logs?action=report.exported').expect(200);
      expect(logs.body.items.some((l: any) => l.entityId === 'labor-cost')).toBe(true);
    });
  });

  it('"neden değişti": son iki tam hafta süre, ücret ve kişiye ayrılır; ücreti görülmeyen kişi yalnız toplamda', async () => {
    const plus = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
    const W1 = plus(mondayOf(istDay(0)), -35);
    const W2 = plus(W1, 7);
    await api(A).post(`/payroll/members/${ali.membershipId}/rates`).send({ payType: 'HOURLY', amount: 180, effectiveFrom: W2 }).expect(201);
    await work(ali, A.branchId, W1, '10:00', '20:00');
    await work(cem, kadikoyId, W1, '10:00', '15:00');
    await work(ali, A.branchId, W2, '10:00', '22:00');
    // Ali'nin Kadıköy'de birimi yok; yardıma gittiği bir saat doğrudan yazılır.
    await db.query(
      `INSERT INTO attendance_records (id, account_id, membership_id, branch_id, clock_in_at, clock_out_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now())`,
      [A.accountId, ali.membershipId, kadikoyId, ist(plus(W2, 1), '10:00'), ist(plus(W2, 1), '11:00')],
    );
    const why = async (who: Person | SignedUp, from: string, to: string, extra = '') => (await api(who).get(`/reports/labor-cost?from=${from}&to=${to}${extra}`).expect(200)).body.why;

    const w = await why(A, W1, plus(W2, 6));
    expect(w).toMatchObject({ diff: 234_000 - 200_000, before: { from: W1, cost: 200_000, minutes: 900 }, after: { from: W2, to: plus(W2, 6), cost: 234_000, minutes: 780 }, ratio: null });
    expect(w.effects).toEqual([{ key: 'hours', effect: 45_000, people: 1 }, { key: 'rate', effect: 39_000, people: 1 }, { key: 'absent', effect: -50_000, people: 1 }]);
    expect(w.people.items.map((p: any) => [p.personName, p.diff, p.cause])).toEqual([['Ali Merkez', 84_000, 'hours'], ['Cem Kadıköy', -50_000, 'absent']]);

    // Kadıköy'ü gören: Ali'nin adı ve ücreti geçmez, farkı "görülmeyen" satırındadır.
    const own = await why(kadikoyPay, W1, plus(W2, 6));
    expect(own.effects).toEqual([{ key: 'absent', effect: -50_000, people: 1 }, { key: 'hidden', effect: 18_000, people: 0 }]);
    expect(JSON.stringify(own)).not.toContain('Ali');
    // Kırpılmış hafta ve tek dönem kıyaslanmaz.
    expect(await why(A, plus(W1, 1), plus(W2, 6))).toBeNull();
    expect(await why(A, W1, plus(W2, 5))).toBeNull();
    expect(await why(A, W1, plus(W2, 6), '&groupBy=month')).toBeNull();

    // Cem'in ücreti ilk haftanın ortasında girilmiş olsa: önceki günü maliyetsizdir, zam almamıştır.
    const extra = [(await work(cem, kadikoyId, plus(W1, 3), '10:00', '15:00')).body.id, (await work(cem, kadikoyId, W2, '10:00', '20:00')).body.id];
    const start = async (day: string) => db.query('UPDATE member_pay_rates SET effective_from = $2::date WHERE membership_id = $1', [cem.membershipId, day]);
    await start(plus(W1, 2));
    const gap = await why(A, W1, plus(W2, 6));
    expect(gap.effects.find((e: any) => e.key === 'rateGap')).toEqual({ key: 'rateGap', effect: 50_000, people: 1 });
    expect(gap.people.items.find((p: any) => p.personName === 'Cem Kadıköy')).toMatchObject({ cause: 'rateGap', hours: 0, rate: 0 });
    await start(istDay(60));
    await db.query('DELETE FROM attendance_records WHERE id = ANY($1::uuid[])', [extra]);
  });

  describe('ciro hedefi', () => {
    const every = (tl: number) => Array(7).fill(tl);
    const svc = () => app.get(SalesTargetsService);

    it('girme yetkisi: sahip girer, şube müdürü ve personel giremez, doğrulama', async () => {
      await api(mgr).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: every(10_000) }).expect(403);
      await api(ali).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: every(10_000) }).expect(403);
      await api(A).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: [1, 2, 3] }).expect(400);
      await api(A).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: every(-1) }).expect(400);
      await api(A).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: every(10_000), alertThresholdPct: 0 }).expect(400);
      await api(B, B).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: every(10_000) }).expect(404);

      const set = await api(A).put(`/sales-targets/${A.branchId}`).send({ dailyAmounts: every(10_000), checkHour: 0 }).expect(200);
      expect(set.body).toMatchObject({ dailyAmounts: every(1_000_000), alertEnabled: true, alertThresholdPct: 100, checkHour: 0 });
      await api(A).put(`/sales-targets/${kadikoyId}`).send({ dailyAmounts: every(1_000), checkHour: 0 }).expect(200);
      await api(A).put(`/sales-targets/${modaId}`).send({ dailyAmounts: every(400.5), checkHour: 0 }).expect(200);
    });

    it('listeleme yetkiye göre', async () => {
      const own = (await api(A).get('/sales-targets').expect(200)).body;
      expect(own).toHaveLength(3);
      expect(own.every((b: any) => b.canManage)).toBe(true);
      const m = (await api(mgr).get('/sales-targets').expect(200)).body;
      expect(m.map((b: any) => b.branchId)).toEqual([A.branchId]);
      expect(m[0]).toMatchObject({ canManage: false, target: { dailyAmounts: every(1_000_000) } });
      await api(ali).get('/sales-targets').expect(403);
      expect((await api(B, B).get('/sales-targets').expect(200)).body.every((b: any) => b.target === null)).toBe(true);
    });

    it('genel bakış seçilen günün hedefini gösterir', async () => {
      const o = (await api(A).get(`/overview/daily?day=${D}`).expect(200)).body;
      expect(o.target).toMatchObject({ target: 1_000_000 + 100_000 + 40_050, net: 600_000 + 0 + 50_000 });
      expect(o.target.branches.find((b: any) => b.branchId === A.branchId)).toMatchObject({ target: 1_000_000, net: 600_000, achievement: 60 });
    });

    it('dün hedefin altında kalan şube için bir kez bildirim; veri yoksa ve hedef tutunca yok', async () => {
      const results = (await svc().runDueChecks()).filter((r) => r.accountId === A.accountId);
      const byBranch = Object.fromEntries(results.map((r) => [r.branchId, r]));
      expect(byBranch[A.branchId]).toMatchObject({ day: D, status: 'MISSED' });
      expect(byBranch[A.branchId].notified).toBeGreaterThanOrEqual(2);
      expect(byBranch[kadikoyId]).toMatchObject({ status: 'NO_DATA', notified: 0 });
      expect(byBranch[modaId]).toMatchObject({ status: 'MET', notified: 0 });

      const mine = (p: { token: string }) => api(p).get('/notifications').expect(200);
      const ownerN = (await mine(A)).body.items.filter((n: any) => n.kind === 'SALES_TARGET_MISSED');
      expect(ownerN).toHaveLength(1);
      expect(ownerN[0].title).toContain('Merkez');
      expect(ownerN[0].body).toContain('6.000 TL');
      expect(ownerN[0].body).toContain('%60');
      expect(ownerN[0].link).toBe(`/panel?gun=${D}&sube=${A.branchId}`);
      expect((await mine(mgr)).body.items.filter((n: any) => n.kind === 'SALES_TARGET_MISSED')).toHaveLength(1);
      // Personel satış göremez: bildirim almaz.
      expect((await mine(ali)).body.items.filter((n: any) => n.kind === 'SALES_TARGET_MISSED')).toHaveLength(0);

      // İkinci çalıştırma aynı günü tekrar bildirmez.
      expect((await svc().runDueChecks()).filter((r) => r.accountId === A.accountId)).toEqual([]);
      expect((await mine(A)).body.items.filter((n: any) => n.kind === 'SALES_TARGET_MISSED')).toHaveLength(1);

      const list = (await api(A).get('/sales-targets').expect(200)).body;
      expect(list.find((b: any) => b.branchId === A.branchId).recent[0]).toMatchObject({ day: D, status: 'MISSED', achievement: 60 });
    });

    it('kontrol saati gelmeden bakılmaz; salt okunur hesaba bildirim gitmez', async () => {
      const C = await signup(app, 'Salt Okunur Kafe');
      await as(app, C.token, C.accountId).put(`/sales-targets/${C.branchId}`).send({ dailyAmounts: every(100), checkHour: 23 }).expect(200);
      // İstanbul saatiyle 22:59: kontrol saati gelmedi.
      const early = new Date(`${istDay(0)}T22:59:00+03:00`);
      expect(await svc().checkAccount(C.accountId, early)).toEqual([]);
      const late = new Date(`${istDay(0)}T23:30:00+03:00`);
      // Deneme kontrol anından önce bitmiş olsun.
      await db.query(`UPDATE accounts SET trial_ends_at = $2::timestamptz AT TIME ZONE 'UTC' WHERE id = $1`, [C.accountId, early.toISOString()]);
      expect(await svc().checkAccount(C.accountId, late)).toEqual([]);
    });

    it('hedef kaldırılır', async () => {
      await api(mgr).delete(`/sales-targets/${modaId}`).expect(403);
      await api(A).delete(`/sales-targets/${modaId}`).expect(200);
      await api(A).delete(`/sales-targets/${modaId}`).expect(404);
    });
  });
});
