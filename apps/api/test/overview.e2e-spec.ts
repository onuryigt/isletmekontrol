/**
 * Genel bakış: günlük satış kartları, personel ücreti ve personel
 * maliyetinin ciroya oranı; yetki kapsamı ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, uniqueEmail, secretScan } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';
/** İstanbul'da bugünden n gün önceki gün. */
const istDay = (back: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
/** İstanbul saatiyle bir an (ISO). */
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('genel bakış: günlük satış ve personel maliyeti', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let s1: Person;
  let s2: Person;
  let s3: Person;
  let payOnly: Person;
  let payMgr: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const D = istDay(1); // seçilen gün: dün
  const D1 = istDay(2); // bir önceki gün
  const D7 = istDay(8); // geçen haftanın aynı günü

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('genel'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function pushSales(branchId: string, sales: object[]) {
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: `Kasa ${branchId.slice(0, 4)}`, kind: 'API' }).expect(201);
    const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa 1' }).expect(201);
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key.body.key}`).send({ sales }).expect(200);
  }

  const sale = (id: string, at: string, total: number, extra: object = {}) => ({ externalId: id, soldAt: at, total, ...extra });

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Genel Bakış Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    s1 = await invite('Personel', [{ branchId: A.branchId }], 'Ali Saatlik');
    s2 = await invite('Personel', [{ branchId: A.branchId }], 'Bora Aylık');
    s3 = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Ücretsiz');

    // Yalnızca ücret görebilen ve ücret yönetebilen özel roller.
    const viewRole = await api(A).post('/roles').send({ name: 'Muhasebe', permissions: [{ permission: 'PAYROLL_VIEW', scope: 'ACCOUNT' }] }).expect(201);
    const manageRole = await api(A)
      .post('/roles')
      .send({
        name: 'İK Yöneticisi',
        permissions: [
          { permission: 'PAYROLL_VIEW', scope: 'BUSINESS' },
          { permission: 'PAYROLL_MANAGE', scope: 'BUSINESS' },
          { permission: 'MEMBER_VIEW', scope: 'BUSINESS' },
        ],
      })
      .expect(201);
    for (const [roleId, who] of [[viewRole.body.id, 'Muhasebeci'], [manageRole.body.id, 'İK']] as const) {
      const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ucret'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
      const acc = await request(app.getHttpServer())
        .post('/invitations/accept')
        .send({ token: inv.body.token, fullName: who, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
        .expect(200);
      if (who === 'Muhasebeci') payOnly = { token: acc.body.accessToken, membershipId: acc.body.membershipId };
      else payMgr = { token: acc.body.accessToken, membershipId: acc.body.membershipId };
    }

    // Satışlar (TL). Merkez seçilen gün: 5000 + 1200 − 200 iade, 300 iptal → net 6000.
    await pushSales(A.branchId, [
      sale('M1', ist(D, '12:00'), 5000),
      sale('M2', ist(D, '13:30'), 1200),
      sale('M3', ist(D, '14:00'), 200, { type: 'RETURN' }),
      sale('M4', ist(D, '15:00'), 300, { status: 'CANCELLED' }),
      sale('M5', ist(D1, '12:00'), 4000),
      sale('M6', ist(D7, '12:00'), 3000),
      // İstanbul'da seçilen günün 00:30'u (UTC'de bir önceki gün): seçilen güne sayılır.
      sale('M7', ist(D, '00:30'), 0.5),
    ]);
    await pushSales(kadikoyId, [sale('K1', ist(D, '18:00'), 500)]);

    // Ücretler: Ali saatlik 150 TL, Bora aylık 33.750 TL (225 saat → 150 TL/saat), Cem ücretsiz.
    await api(A).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 150, effectiveFrom: istDay(30) }).expect(201);
    await api(A).post(`/payroll/members/${s2.membershipId}/rates`).send({ payType: 'MONTHLY', amount: 33750, effectiveFrom: istDay(30) }).expect(201);
    // Ali'ye bugünden geçerli zam: dünün maliyetini değiştirmez.
    await api(A).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 200 }).expect(201);

    // Mesai: Ali 8 saat, Bora 4 saat (Merkez), Cem 5 saat (Kadıköy).
    const work = (who: Person, branchId: string, from: string, to: string) =>
      api(A).post('/attendance').send({ membershipId: who.membershipId, branchId, clockInAt: ist(D, from), clockOutAt: ist(D, to) }).expect(201);
    await work(s1, A.branchId, '10:00', '18:00');
    await work(s2, A.branchId, '12:00', '16:00');
    await work(s3, kadikoyId, '13:00', '18:00');
    await api(A).post('/shifts').send({ membershipId: s1.membershipId, branchId: A.branchId, startsAt: ist(D, '09:00'), endsAt: ist(D, '17:00') }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  it('hesap sahibi: üç günün satışı, şube kırılımı, maliyet ve oran', async () => {
    const res = await api(A).get(`/overview/daily?day=${D}`).expect(200);
    const b = res.body;
    expect(b).toMatchObject({ day: D, previousDay: D1, lastWeekDay: D7, timeZone: TZ, isToday: false });
    expect(b.sales.total.day).toEqual({ net: 650_050, gross: 670_050, returns: 20_000, receipts: 4, avgBasket: 167_513, cancelledCount: 1 });
    expect(b.sales.total.previousDay.net).toBe(400_000);
    expect(b.sales.total.lastWeek.net).toBe(300_000);
    expect(b.sales.total.previousDaySameTime).toBeNull();
    const merkez = b.sales.branches.find((x: any) => x.id === A.branchId);
    expect(merkez.day.net).toBe(600_050);
    expect(b.sales.branches.find((x: any) => x.id === kadikoyId).day.net).toBe(50_000);
    expect(b.sales.lastSaleAt).not.toBeNull();

    // Maliyet: Ali 8 × 150 + Bora 4 × 150 = 1800 TL; Cem ücretsiz.
    expect(b.labor.total.day).toMatchObject({ cost: 180_000, minutes: 17 * 60, plannedCost: 120_000, plannedMinutes: 480, openRecords: 0 });
    expect(b.labor.total.day.ratio).toBe(Math.round((180_000 / 650_050) * 1000) / 10);
    const lm = b.labor.branches.find((x: any) => x.id === A.branchId);
    expect(lm.day).toMatchObject({ cost: 180_000, ratio: 30 });
    expect(b.labor.branches.find((x: any) => x.id === kadikoyId).day).toMatchObject({ cost: 0, minutes: 300, ratio: 0 });
    expect(b.labor.total.previousDay).toMatchObject({ cost: 0, ratio: 0 });
    expect(b.labor.missingRates).toEqual([{ membershipId: s3.membershipId, personName: 'Cem Ücretsiz' }]);
  });

  it('bugün seçiliyse önceki günler aynı saate kadar da verilir', async () => {
    const res = await api(A).get('/overview/daily').expect(200);
    expect(res.body.isToday).toBe(true);
    expect(res.body.day).toBe(istDay(0));
    expect(res.body.sales.total.previousDaySameTime).toMatchObject({ net: expect.any(Number) });
    expect(res.body.sales.total.lastWeekSameTime).toMatchObject({ net: expect.any(Number) });
    // Dün (seçilen gün) 00:30'daki satış, bugün 00:30'dan sonra sorulduğu sürece aynı saate kadar sayılır.
    expect(res.body.sales.total.previousDaySameTime.net).toBeLessThanOrEqual(res.body.sales.total.previousDay.net);
  });

  it('işletme ve şube filtresi', async () => {
    const one = await api(A).get(`/overview/daily?day=${D}&branchId=${kadikoyId}`).expect(200);
    expect(one.body.sales.branches.map((x: any) => x.id)).toEqual([kadikoyId]);
    expect(one.body.labor.branches.map((x: any) => x.id)).toEqual([kadikoyId]);
    const biz = await api(A).get(`/overview/daily?day=${D}&businessId=${A.businessId}`).expect(200);
    expect(biz.body.sales.branches).toHaveLength(2);
  });

  it('şube müdürü kendi şubesinin satışını görür, maliyet ve oran görmez', async () => {
    const res = await api(mgr).get(`/overview/daily?day=${D}`).expect(200);
    expect(res.body.sales.branches.map((x: any) => x.id)).toEqual([A.branchId]);
    expect(res.body.sales.total.day.net).toBe(600_050);
    expect(res.body.labor).toBeNull();
    await api(mgr).get(`/overview/daily?day=${D}&branchId=${kadikoyId}`).expect(403);
  });

  it('yalnızca ücret görebilen kişi maliyeti görür, ciroyu ve oranı görmez', async () => {
    const res = await api(payOnly).get(`/overview/daily?day=${D}`).expect(200);
    expect(res.body.sales).toBeNull();
    expect(res.body.labor.total.day).toMatchObject({ cost: 180_000, ratio: null });
    expect(res.body.labor.branches.every((x: any) => x.day.ratio === null)).toBe(true);
  });

  it('personel genel bakış rakamlarını göremez', async () => {
    await api(s1).get(`/overview/daily?day=${D}`).expect(403);
  });

  it('geçersiz ve gelecek gün reddedilir; başka hesabın şubesi bulunmaz', async () => {
    await api(A).get('/overview/daily?day=2026-13-01').expect(400);
    await api(A).get(`/overview/daily?day=${istDay(-2)}`).expect(400);
    await api(B, B).get(`/overview/daily?branchId=${kadikoyId}`).expect(404);
    const other = await api(B, B).get('/overview/daily').expect(200);
    expect(other.body.sales.total.day.net).toBe(0);
    expect(other.body.labor.missingRates).toEqual([]);
  });

  describe('ücretler', () => {
    it('sahip güncel ücretleri ve geçmişi görür; kişi listesinde ücret yoktur', async () => {
      const cur = await api(A).get('/payroll/rates').expect(200);
      const ali = cur.body.find((r: any) => r.membershipId === s1.membershipId);
      expect(ali.current).toMatchObject({ payType: 'HOURLY', amount: 20_000, hourlyCost: 20_000, effectiveFrom: istDay(0) });
      const bora = cur.body.find((r: any) => r.membershipId === s2.membershipId);
      expect(bora.current).toMatchObject({ payType: 'MONTHLY', amount: 3_375_000, monthlyHours: 225, hourlyCost: 15_000 });
      expect(cur.body.find((r: any) => r.membershipId === s3.membershipId).current).toBeNull();
      const hist = await api(A).get(`/payroll/members/${s1.membershipId}/rates`).expect(200);
      expect(hist.body.rates.map((r: any) => r.amount)).toEqual([20_000, 15_000]);
      const members = await api(A).get('/members').expect(200);
      expect(JSON.stringify(members.body)).not.toMatch(/payRate|hourlyCost|"amount"/);
    });

    it('aynı gün için yeniden girilen ücret öncekinin yerine geçer, kayıt işlem geçmişine yazılır', async () => {
      await api(A).post(`/payroll/members/${s3.membershipId}/rates`).send({ payType: 'HOURLY', amount: 100, effectiveFrom: D }).expect(201);
      const again = await api(A).post(`/payroll/members/${s3.membershipId}/rates`).send({ payType: 'HOURLY', amount: 120, effectiveFrom: D }).expect(201);
      const hist = await api(A).get(`/payroll/members/${s3.membershipId}/rates`).expect(200);
      expect(hist.body.rates).toHaveLength(1);
      const res = await api(A).get(`/overview/daily?day=${D}`).expect(200);
      expect(res.body.labor.total.day.cost).toBe(180_000 + 5 * 12_000);
      expect(res.body.labor.missingRates).toEqual([]);
      const logs = await api(A).get('/account/audit-logs?action=payroll.rate_set').expect(200);
      expect(logs.body.items.length).toBeGreaterThanOrEqual(4);
      expect(secretScan(logs.body.items.map((i: any) => i.meta))).not.toMatch(/12000|120/);
      await api(A).delete(`/payroll/rates/${again.body.id}`).expect(200);
      const after = await api(A).get(`/payroll/members/${s3.membershipId}/rates`).expect(200);
      expect(after.body.rates).toHaveLength(0);
    });

    it('izni olmayan ücret göremez ve giremez', async () => {
      await api(mgr).get('/payroll/rates').expect(403);
      await api(mgr).get(`/payroll/members/${s1.membershipId}/rates`).expect(403);
      await api(mgr).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 1 }).expect(403);
      await api(s1).get(`/payroll/members/${s1.membershipId}/rates`).expect(403);
      await api(payOnly).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 1 }).expect(403);
      const seen = await api(payOnly).get('/payroll/rates').expect(200);
      expect(seen.body.length).toBeGreaterThan(0);
    });

    it('ücret yöneticisi başkasının ücretini girer, kendi ücretini değiştiremez', async () => {
      await api(payMgr).post(`/payroll/members/${s2.membershipId}/rates`).send({ payType: 'MONTHLY', amount: 36000, monthlyHours: 180, effectiveFrom: istDay(0) }).expect(201);
      await api(payMgr).post(`/payroll/members/${payMgr.membershipId}/rates`).send({ payType: 'HOURLY', amount: 999 }).expect(403);
      // İşletme kapsamındaki yetkili, birimi olmayan (bütün hesapta çalışan) hesap sahibini kapsamaz.
      const members = await api(A).get('/members').expect(200);
      const owner = members.body.find((m: any) => m.role.isOwner);
      await api(payMgr).post(`/payroll/members/${owner.id}/rates`).send({ payType: 'HOURLY', amount: 1 }).expect(403);
      // Hesap sahibi kendi ücretini girebilir.
      await api(A).post(`/payroll/members/${owner.id}/rates`).send({ payType: 'HOURLY', amount: 300 }).expect(201);
    });

    it('geçersiz ücret reddedilir; başka hesap ücreti göremez', async () => {
      await api(A).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 0 }).expect(400);
      await api(A).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'YEARLY', amount: 10 }).expect(400);
      await api(A).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 10.123 }).expect(400);
      await api(A).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 10, effectiveFrom: '2026-02-30' }).expect(400);
      await api(B, B).get(`/payroll/members/${s1.membershipId}/rates`).expect(404);
      await api(B, B).post(`/payroll/members/${s1.membershipId}/rates`).send({ payType: 'HOURLY', amount: 10 }).expect(404);
      const other = await api(B, B).get('/payroll/rates').expect(200);
      expect(other.body.map((r: any) => r.membershipId)).not.toContain(s1.membershipId);
    });

    it('kişisel veri dışa aktarımında kişi kendi ücret geçmişini görür', async () => {
      const res = await as(app, s2.token).get('/me/export').expect(200);
      const acc = res.body.accounts.find((a: any) => a.account.id === A.accountId);
      expect(acc.payRates.length).toBeGreaterThanOrEqual(1);
    });
  });
});
