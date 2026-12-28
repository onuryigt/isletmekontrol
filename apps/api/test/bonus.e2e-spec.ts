/**
 * Prim ve hedef (35. aşama): modül kilidi, plan kuralları, yetki kapsamı,
 * mesaiye göre satış dağıtımı, kademeli prim, hakediş ödendi işareti, puan
 * ve ödül, personelin kendi görünümü, satış modülü kapalıyken davranış ve
 * hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { BonusService } from '../src/bonus/bonus.service';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;

/** İki hafta önceki pazartesi (UTC gece yarısı). Hafta İstanbul gününe göre: pazar 21:00 UTC'de yeni hafta başlamıştır. */
const monday = (() => {
  const d = new Date(Date.now() + 3 * 3_600_000 - 14 * DAY);
  d.setUTCHours(0, 0, 0, 0);
  const dow = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - dow * DAY);
})();
const day = (n: number) => new Date(monday.getTime() + n * DAY).toISOString().slice(0, 10);
/** Haftanın n. günü (0 pazartesi), UTC saat (İstanbul = UTC+3). */
const at = (n: number, hour: number, minute = 0) => new Date(monday.getTime() + n * DAY + hour * 3_600_000 + minute * 60_000).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('prim ve hedef', () => {
  let app: INestApplication;
  let service: BonusService;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let s1: Person;
  let s2: Person;
  let s3: Person;
  let mgr: Person;
  let bm: Person;
  let staffRoleId: string;
  let targetPlanId: string;
  let teamPlanId: string;
  let pointsPlanId: string;
  let saleNo = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('prim'), roleId: role.id, units }).expect(201);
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
      .send({ sales: sales.map((s) => ({ externalId: `p${++saleNo}`, ...s })) })
      .expect(200);
  }

  const disabled = (res: request.Response) => {
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'BONUS' });
  };
  const member = (body: any, p: Person) => body.members.find((m: any) => m.membershipId === p.membershipId);

  beforeAll(async () => {
    app = await createTestApp();
    service = app.get(BonusService);
    A = await signup(app, 'Prim Kafe');
    B = await signup(app, 'Başka Hesap');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    s1 = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Merkez');
    s2 = await invite('Personel', [{ branchId: A.branchId }], 'Burak Merkez');
    s3 = await invite('Personel', [{ branchId: kadikoyId }], 'Cem Kadıköy');
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    bm = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İşletme Yöneticisi');
    staffRoleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel').id;

    const record = (who: Person, branchId: string, inAt: string, outAt: string) =>
      api(A).post('/attendance').send({ membershipId: who.membershipId, branchId, clockInAt: inAt, clockOutAt: outAt }).expect(201);
    // Pazartesi Ayşe ve Burak birlikte, salı yalnız Ayşe mesaide; çarşamba kimse yok.
    await record(s1, A.branchId, at(0, 6), at(0, 15));
    await record(s2, A.branchId, at(0, 6), at(0, 15));
    await record(s1, A.branchId, at(1, 6), at(1, 15));

    await pushSales(A.branchId, [
      { soldAt: at(0, 10), total: 1000, items: [{ name: 'Latte', quantity: 3, unitPrice: 100 }, { name: 'Tost', quantity: 2, unitPrice: 350 }] },
      { soldAt: at(0, 11), total: 1000, status: 'CANCELLED' },
      { soldAt: at(1, 10), total: 2000 },
      { soldAt: at(2, 10), total: 300 },
    ]);
    // Kadıköy satışı Merkez planına girmez.
    await pushSales(kadikoyId, [{ soldAt: at(0, 10), total: 5000 }]);
  });
  afterAll(() => app.close());

  it('modül kapalıyken uçlar MODULE_DISABLED döner', async () => {
    disabled(await api(A).get('/bonus/plans'));
    disabled(await api(s1).get('/bonus/my'));
    const mods = await api(A).get('/modules').expect(200);
    expect(JSON.stringify(mods.body)).toContain('BONUS');
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
    await api(A).get('/bonus/plans').expect(200);
  });

  describe('planlar', () => {
    it('hatalı kurallar reddedilir', async () => {
      const base = { businessId: A.businessId, branchId: A.branchId, name: 'Hatalı', kind: 'TARGET' };
      await api(A).post('/bonus/plans').send({ ...base, metric: 'QUANTITY', tiers: [{ min: 1, rate: 1 }] }).expect(400);
      await api(A)
        .post('/bonus/plans')
        .send({ ...base, tiers: [{ min: 0, max: 1000, rate: 1 }, { min: 500, rate: 2 }] })
        .expect(400);
      await api(A).post('/bonus/plans').send({ ...base, tiers: [{ min: 0, rate: 150 }] }).expect(400);
      await api(A).post('/bonus/plans').send({ ...base, tiers: [] }).expect(400);
      await api(A).post('/bonus/plans').send({ ...base, kind: 'POINTS', pointsPerTask: 5 }).expect(400);
      await api(A).post('/bonus/plans').send({ ...base, kind: 'POINTS', rewards: [{ points: 10, label: 'Kahve' }] }).expect(400);
    });

    it('yalnızca işletme yöneticisi ve sahip plan yönetir', async () => {
      await api(mgr).get('/bonus/plans').expect(403);
      await api(s1).get('/bonus/plans').expect(403);
      await api(mgr).get('/bonus/my').expect(200);
      const res = await api(bm)
        .post('/bonus/plans')
        .send({ businessId: A.businessId, branchId: A.branchId, name: 'Deneme', kind: 'TARGET', tiers: [{ min: 0, rate: 1 }] })
        .expect(201);
      await api(bm).delete(`/bonus/plans/${res.body.id}`).expect(204);
      expect((await api(A).get('/bonus/plans').expect(200)).body).toHaveLength(0);
    });

    it('ciro hedef planı kademeleriyle oluşur', async () => {
      const res = await api(A)
        .post('/bonus/plans')
        .send({
          businessId: A.businessId,
          branchId: A.branchId,
          name: 'Haftalık ciro primi',
          kind: 'TARGET',
          period: 'WEEKLY',
          metric: 'REVENUE',
          attribution: 'SHIFT',
          roleIds: [staffRoleId],
          tiers: [
            { min: 2000, rate: 2, fixed: 50 },
            { min: 1000, max: 2000, rate: 1 },
          ],
        })
        .expect(201);
      targetPlanId = res.body.id;
      expect(res.body.tiers.map((t: any) => t.min)).toEqual([1000, 2000]);
      expect(res.body.tiers[0].max).toBe(2000);
      expect(res.body.tiers[1].max).toBeNull();

      const team = await api(A)
        .post('/bonus/plans')
        .send({
          businessId: A.businessId,
          branchId: A.branchId,
          name: 'Fiş sayısı ekip primi',
          kind: 'TARGET',
          period: 'WEEKLY',
          metric: 'RECEIPTS',
          attribution: 'BRANCH',
          roleIds: [staffRoleId],
          tiers: [{ min: 3, rate: 10 }],
        })
        .expect(201);
      teamPlanId = team.body.id;

      const list = await api(A).get('/bonus/plans').expect(200);
      expect(list.body.map((p: any) => p.name)).toEqual(['Haftalık ciro primi', 'Fiş sayısı ekip primi']);
      expect(list.body[0].current).toMatchObject({ people: 2 });
    });
  });

  describe('sonuçlar ve hakediş', () => {
    it('satış mesaideki kişilere bölünür, kademe primi hesaplanır', async () => {
      const res = await api(A).get(`/bonus/plans/${targetPlanId}/results?day=${day(3)}`).expect(200);
      expect(res.body.period).toMatchObject({ start: day(0), end: day(6), ended: true, current: false });
      expect(res.body.members).toHaveLength(2);
      // Pazartesi 1000 ikiye, salı 2000 Ayşe'ye; iptal ve Kadıköy satışı sayılmaz.
      expect(member(res.body, s1)).toMatchObject({ value: 2500, tierIndex: 1, amount: 100 });
      expect(member(res.body, s2)).toMatchObject({ value: 500, tierIndex: -1, amount: 0, next: { index: 0, min: 1000, remaining: 500 } });
      // Çarşamba kimse mesaide değildi.
      expect(res.body.unattributed).toBe(300);
      expect(res.body.totals).toMatchObject({ people: 2, amount: 100, paid: 0, unpaid: 100 });
    });

    it('şube bazlı yazımda herkes şubenin toplamını alır', async () => {
      const res = await api(A).get(`/bonus/plans/${teamPlanId}/results?day=${day(0)}`).expect(200);
      expect(res.body.period).toMatchObject({ start: day(0), end: day(6), ended: true });
      expect(member(res.body, s1)).toMatchObject({ value: 3, tierIndex: 0, amount: 30 });
      expect(member(res.body, s2)).toMatchObject({ value: 3, tierIndex: 0, amount: 30 });
    });

    it('hakediş ödendi işaretlenir, tekrar işaretlenemez, geri alınır', async () => {
      const current = await api(A).get(`/bonus/plans/${targetPlanId}/results`).expect(200);
      await api(A)
        .post('/bonus/payouts')
        .send({ planId: targetPlanId, membershipId: s1.membershipId, periodStart: current.body.period.start })
        .expect(400);
      await api(A).post('/bonus/payouts').send({ planId: targetPlanId, membershipId: s2.membershipId, periodStart: day(0) }).expect(400);
      await api(A).post('/bonus/payouts').send({ planId: targetPlanId, membershipId: s1.membershipId, periodStart: day(1) }).expect(400);
      await api(mgr).post('/bonus/payouts').send({ planId: targetPlanId, membershipId: s1.membershipId, periodStart: day(0) }).expect(403);

      const paid = await api(A)
        .post('/bonus/payouts')
        .send({ planId: targetPlanId, membershipId: s1.membershipId, periodStart: day(0), note: 'Maaşla birlikte' })
        .expect(201);
      expect(paid.body).toMatchObject({ amount: 100, value: 2500, paidByName: 'Hesap Sahibi', note: 'Maaşla birlikte' });
      await api(A).post('/bonus/payouts').send({ planId: targetPlanId, membershipId: s1.membershipId, periodStart: day(0) }).expect(409);

      const res = await api(A).get(`/bonus/plans/${targetPlanId}/results?day=${day(0)}`).expect(200);
      expect(member(res.body, s1).payouts).toHaveLength(1);
      expect(res.body.totals).toMatchObject({ amount: 100, paid: 100, unpaid: 0 });

      // Personel kendi geçmişinde ödendi görür; başkasını görmez.
      const mine = await api(s1).get('/bonus/my').expect(200);
      const plan = mine.body.plans.find((p: any) => p.id === targetPlanId);
      const week = plan.history.find((h: any) => h.periodStart === day(0));
      expect(week).toMatchObject({ value: 2500, amount: 100, status: 'PAID', paidAmount: 100 });
      expect(JSON.stringify(mine.body)).not.toContain('Burak');
      const other = await api(s2).get('/bonus/my').expect(200);
      expect(other.body.plans.find((p: any) => p.id === targetPlanId).history.find((h: any) => h.periodStart === day(0))).toMatchObject({
        value: 500,
        status: 'NONE',
      });
      // Kadıköy'deki personel Merkez planında değil.
      expect((await api(s3).get('/bonus/my').expect(200)).body.plans).toHaveLength(0);

      await api(A).delete(`/bonus/payouts/${paid.body.id}`).expect(204);
      const again = await api(s1).get('/bonus/my').expect(200);
      expect(again.body.plans.find((p: any) => p.id === targetPlanId).history.find((h: any) => h.periodStart === day(0)).status).toBe('UNPAID');
    });

    it('plan güncellenince sonuç yeni kurala göre hesaplanır', async () => {
      await api(A)
        .put(`/bonus/plans/${targetPlanId}`)
        .send({ tiers: [{ min: 0, rate: 1 }] })
        .expect(200);
      const res = await api(A).get(`/bonus/plans/${targetPlanId}/results?day=${day(0)}`).expect(200);
      expect(member(res.body, s1)).toMatchObject({ amount: 25 });
      expect(member(res.body, s2)).toMatchObject({ amount: 5 });
    });
  });

  describe('puan ve ödül', () => {
    it('işletmenin bugünü dönem başlangıcıyla aynı takvimden gelir', async () => {
      const real = service.now;
      // İstanbul'da yeni haftanın pazartesi günü 00.07; UTC'de hâlâ pazar.
      service.now = () => new Date('2026-12-27T21:07:00Z');
      try {
        const listed = (await api(A).get('/bonus/plans').expect(200)).body;
        const result = (await api(A).get(`/bonus/plans/${listed[0].id}/results`).expect(200)).body.plan;
        const mine = (await api(s1).get('/bonus/my').expect(200)).body.plans;
        expect(mine.length).toBeGreaterThan(0);
        for (const plan of [...listed, result, ...mine]) expect(plan.businessToday).toBe('2026-12-28');
      } finally {
        service.now = real;
      }
    });

    it('ürün, görev ve elle puan toplanır; ödül verildi işaretlenir', async () => {
      const res = await api(A)
        .post('/bonus/plans')
        .send({
          businessId: A.businessId,
          branchId: A.branchId,
          name: 'Kahve puanı',
          kind: 'POINTS',
          period: 'WEEKLY',
          attribution: 'SHIFT',
          roleIds: [staffRoleId],
          pointsPerTask: 10,
          productPoints: [{ match: ['latte'], points: 2 }],
          rewards: [
            { points: 100, label: 'Ücretsiz tatlı' },
            { points: 20, label: 'Ücretsiz kahve' },
          ],
        })
        .expect(201);
      pointsPlanId = res.body.id;

      // Geçmiş hafta: pazartesi 3 latte × 2 puan iki kişiye bölünür.
      const past = await api(A).get(`/bonus/plans/${pointsPlanId}/results?day=${day(0)}`).expect(200);
      expect(member(past.body, s1)).toMatchObject({ salesPoints: 3, taskPoints: 0, manualPoints: 0, value: 3 });
      expect(member(past.body, s2)).toMatchObject({ salesPoints: 3, value: 3 });

      // Bu hafta: Ayşe bir görev tamamlar ve elle 15 puan alır.
      const task = await api(A).post('/tasks').send({ branchId: A.branchId, title: 'Vitrini düzenle', assigneeId: s1.membershipId }).expect(201);
      await api(s1).post(`/tasks/${task.body.id}/complete`).send({ done: true }).expect(201);
      await api(A).post(`/bonus/plans/${targetPlanId}/points`).send({ membershipId: s1.membershipId, points: 5, reason: 'Hedef planı' }).expect(400);
      await api(A).post(`/bonus/plans/${pointsPlanId}/points`).send({ membershipId: s3.membershipId, points: 5, reason: 'Başka şube' }).expect(404);
      await api(A).post(`/bonus/plans/${pointsPlanId}/points`).send({ membershipId: s1.membershipId, points: 15, reason: 'Müşteri övgüsü' }).expect(201);

      const now = await api(A).get(`/bonus/plans/${pointsPlanId}/results`).expect(200);
      const ayse = member(now.body, s1);
      expect(ayse).toMatchObject({ taskPoints: 10, manualPoints: 15, value: 25 });
      expect(ayse.rewardsEarned.map((r: any) => r.label)).toEqual(['Ücretsiz kahve']);
      expect(ayse.nextReward).toMatchObject({ points: 100, remaining: 75 });
      const adj = await api(A).get(`/bonus/plans/${pointsPlanId}/points`).expect(200);
      expect(adj.body).toMatchObject([{ name: 'Ayşe Merkez', points: 15, reason: 'Müşteri övgüsü' }]);

      // Dönem bitmeden ödül verildi işaretlenemez.
      const periodStart = now.body.period.start;
      await api(A).post('/bonus/payouts').send({ planId: pointsPlanId, membershipId: s1.membershipId, periodStart, rewardPoints: 20 }).expect(400);

      // Hafta bittikten sonra.
      const real = service.now;
      service.now = () => new Date(Date.now() + 8 * DAY);
      try {
        await api(A).post('/bonus/payouts').send({ planId: pointsPlanId, membershipId: s1.membershipId, periodStart, rewardPoints: 100 }).expect(400);
        await api(A)
          .post('/bonus/payouts')
          .send({ planId: pointsPlanId, membershipId: s1.membershipId, periodStart, rewardPoints: 20 })
          .expect(201);
        const mine = await api(s1).get('/bonus/my').expect(200);
        const plan = mine.body.plans.find((p: any) => p.id === pointsPlanId);
        const week = plan.history.find((h: any) => h.periodStart === periodStart);
        expect(week.rewardsEarned).toEqual([expect.objectContaining({ label: 'Ücretsiz kahve', given: true })]);
      } finally {
        service.now = real;
      }
    });
  });

  it('satış modülü kapalıyken satışa bağlı değer hesaplanmaz', async () => {
    await api(A).put('/modules/SALES').send({ enabled: false }).expect(200);
    try {
      const res = await api(A).get(`/bonus/plans/${targetPlanId}/results?day=${day(0)}`).expect(200);
      expect(res.body.salesUnavailable).toBe('SALES_MODULE_OFF');
      expect(res.body.salesUnavailableText).toEqual(expect.any(String));
      expect(member(res.body, s1)).toMatchObject({ value: null, amount: 0 });
      const pts = await api(A).get(`/bonus/plans/${pointsPlanId}/results`).expect(200);
      expect(member(pts.body, s1)).toMatchObject({ salesPoints: null, taskPoints: 10, manualPoints: 15 });
    } finally {
      await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    }
  });

  it('başka hesap planları göremez', async () => {
    await api(B, B).put('/modules/BONUS').send({ enabled: true }).expect(200);
    expect((await api(B, B).get('/bonus/plans').expect(200)).body).toHaveLength(0);
    await api(B, B).get(`/bonus/plans/${targetPlanId}/results`).expect(404);
    await api(B, B).put(`/bonus/plans/${targetPlanId}`).send({ name: 'Ele geçir' }).expect(404);
    await api(B, B)
      .post('/bonus/payouts')
      .send({ planId: targetPlanId, membershipId: s1.membershipId, periodStart: day(0) })
      .expect(404);
    await api(B, B)
      .post('/bonus/plans')
      .send({ businessId: A.businessId, name: 'Sızma', kind: 'TARGET', tiers: [{ min: 0, rate: 1 }] })
      .expect(404);
  });
});
