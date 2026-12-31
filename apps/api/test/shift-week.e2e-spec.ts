/**
 * Vardiya planı derinliği: haftalık özet (izinler, haftalık sınır, saat saat
 * kapsama, planlanan maliyet, beklenen ciro) ve geçen haftayı kopyalama.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { mondayOf } from '../src/workforce/shift-template';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const TZ = 'Europe/Istanbul';
/** İstanbul saatiyle gün + saat → ISO. */
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

describe('vardiya planı: haftalık özet ve hafta kopyalama', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let ayse: Person;
  let mehmet: Person;
  let mgr: Person;
  let thisMonday: string;
  let week: string;
  let key: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('haftalik'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const shift = (p: Person, day: string, from: string, to: string) =>
    api(A).post('/shifts').send({ branchId: A.branchId, membershipId: p.membershipId, startsAt: at(day, from), endsAt: at(day, to), allowWarnings: true }).expect(201);

  const summary = (p: { token: string }, weekStart = week, account = A) => api(p, account).get('/shifts/week-summary').query({ branchId: A.branchId, weekStart });

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Haftalık Kafe');
    B = await signup(app, 'Başka Kafe');
    ayse = await invite('Personel', 'Ayşe Yılmaz');
    mehmet = await invite('Personel', 'Mehmet Demir');
    mgr = await invite('Şube Müdürü', 'Müdür Ali');
    thisMonday = mondayOf(localParts(new Date(), TZ).day);
    week = addDays(thisMonday, 7);

    // Ayşe altı gün 8 saat (48 saat: haftalık 45 saati aşar), Mehmet pazartesi 12–20.
    for (let i = 0; i < 6; i++) await shift(ayse, addDays(week, i), '09:00', '17:00');
    await shift(mehmet, week, '12:00', '20:00');

    // Ücret: Ayşe saatlik 100 TL; Mehmet'in ücreti yok.
    await api(A).post(`/payroll/members/${ayse.membershipId}/rates`).send({ payType: 'HOURLY', amount: 100, effectiveFrom: '2020-01-01' }).expect(201);

    // İzin: Mehmet çarşamba–perşembe onaylı, Ayşe pazar onay bekliyor.
    const l1 = (await api(mehmet).post('/leaves').send({ type: 'ANNUAL', startDate: addDays(week, 2), endDate: addDays(week, 3) }).expect(201)).body;
    await api(A).post(`/leaves/${l1.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
    await api(ayse).post('/leaves').send({ type: 'ANNUAL', startDate: addDays(week, 6), endDate: addDays(week, 6) }).expect(201);

    // Geçmiş satışlar: iki ve üç hafta önceki pazartesiler.
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key as string;
    const w2 = addDays(week, -14);
    const w3 = addDays(week, -21);
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({
        sales: [
          { externalId: 'S1', receiptNo: '1', soldAt: at(w2, '10:15'), total: 100, items: [{ name: 'Latte', quantity: 1, unitPrice: 100 }] },
          { externalId: 'S2', receiptNo: '2', soldAt: at(w2, '12:30'), total: 50, items: [{ name: 'Su', quantity: 1, unitPrice: 50 }] },
          { externalId: 'S3', receiptNo: '3', soldAt: at(w3, '10:45'), total: 300, items: [{ name: 'Tost', quantity: 1, unitPrice: 300 }] },
          { externalId: 'S4', receiptNo: '4', soldAt: at(w3, '11:00'), total: 999, status: 'CANCELLED', items: [{ name: 'Tost', quantity: 1, unitPrice: 999 }] },
        ],
      })
      .expect(200);
  });
  afterAll(() => app.close());

  describe('haftalık özet', () => {
    it('kişi başı haftalık saat ve sınır aşımı', async () => {
      const s = (await summary(A).expect(200)).body;
      expect(s.weeklyLimitMinutes).toBe(45 * 60);
      const by = Object.fromEntries(s.people.map((p: any) => [p.personName, p]));
      expect(by['Ayşe Yılmaz']).toMatchObject({ weekMinutes: 48 * 60, branchMinutes: 48 * 60, shiftCount: 6, overLimit: true });
      expect(by['Mehmet Demir']).toMatchObject({ weekMinutes: 8 * 60, shiftCount: 1, overLimit: false });
      expect(by['Müdür Ali']).toMatchObject({ weekMinutes: 0, shiftCount: 0, overLimit: false });
      expect(s.totals).toMatchObject({ plannedMinutes: 56 * 60, overLimit: 1 });
    });

    it('izinler: onaylı ve bekleyen, haftaya düşen günlerle', async () => {
      const s = (await summary(A).expect(200)).body;
      const mehmetLeave = s.leaves.find((l: any) => l.membershipId === mehmet.membershipId);
      expect(mehmetLeave).toMatchObject({ status: 'APPROVED', type: 'ANNUAL', days: [addDays(week, 2), addDays(week, 3)], personName: 'Mehmet Demir' });
      const ayseLeave = s.leaves.find((l: any) => l.membershipId === ayse.membershipId);
      expect(ayseLeave).toMatchObject({ status: 'PENDING', days: [addDays(week, 6)] });
    });

    it('gün gün: planlı saat, kişi ve saat saat kapsama', async () => {
      const s = (await summary(A).expect(200)).body;
      expect(s.days).toHaveLength(7);
      const mon = s.days[0];
      expect(mon).toMatchObject({ date: week, weekday: 1, plannedMinutes: 16 * 60, people: 2 });
      expect(mon.coverage[8]).toBe(0);
      expect(mon.coverage[9]).toBe(1);
      expect(mon.coverage[12]).toBe(2);
      expect(mon.coverage[16]).toBe(2);
      expect(mon.coverage[17]).toBe(1);
      expect(mon.coverage[20]).toBe(0);
      expect(s.days[6]).toMatchObject({ plannedMinutes: 0, people: 0 });
    });

    it('maliyet ve beklenen ciro: son 4 haftanın satış olan aynı günleri', async () => {
      const s = (await summary(A).expect(200)).body;
      expect(s.costVisible).toBe(true);
      expect(s.salesVisible).toBe(true);
      const mon = s.days[0];
      // Ayşe 8 saat × 100 TL; Mehmet'in ücreti yok.
      expect(mon.plannedCost).toBe(80000);
      expect(mon.basisDays).toBe(2);
      expect(mon.expectedHours[10]).toBe(Math.round((10000 + 30000) / 2));
      expect(mon.expectedHours[12]).toBe(2500);
      expect(mon.expectedHours[11]).toBe(0);
      expect(mon.expectedNet).toBe(22500);
      expect(mon.ratio).toBeCloseTo(355.6, 1);
      expect(s.days[1]).toMatchObject({ plannedCost: 80000, expectedNet: null, basisDays: 0, ratio: null });
      expect(s.missingRates).toEqual([{ membershipId: mehmet.membershipId, personName: 'Mehmet Demir' }]);
      expect(s.totals.plannedCost).toBe(6 * 80000);
      expect(s.totals.expectedNet).toBe(22500);
    });

    it('şube müdürü maliyeti görmez, ciroyu görür', async () => {
      const s = (await summary(mgr).expect(200)).body;
      expect(s.costVisible).toBe(false);
      expect(s.days.every((d: any) => d.plannedCost === null && d.ratio === null)).toBe(true);
      expect(s.missingRates).toEqual([]);
      expect(s.totals.plannedCost).toBeNull();
      expect(s.days[0].expectedNet).toBe(22500);
    });

    it('personel göremez, başka hesap şubeyi bulamaz, hafta pazartesi olmalı', async () => {
      await summary(ayse).expect(403);
      await summary(B, week, B).expect((r) => expect([403, 404]).toContain(r.status));
      await summary(A, addDays(week, 1)).expect(400);
    });
  });

  it('bugünün yarım satışı ortalamaya girmez', async () => {
    const before = (await summary(A).expect(200)).body.days;
    const now = new Date().toISOString();
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
      .send({ sales: [{ externalId: 'BUGUN', receiptNo: '9', soldAt: now, total: 70, items: [{ name: 'Su', quantity: 1, unitPrice: 70 }] }] }).expect(200);
    expect((await summary(A).expect(200)).body.days).toEqual(before);
  });

  it('pazar gecesi başlayan vardiya pazartesinin ilk saatlerini doldurur, haftanın toplamına girmez', async () => {
    const monday = addDays(week, 42);
    const day = async () => (await summary(A, monday).expect(200)).body.days[0];
    expect(await day()).toMatchObject({ previousPlanned: false, coverage: expect.not.arrayContaining([1]) });
    await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: mehmet.membershipId, startsAt: at(addDays(monday, -1), '18:00'), endsAt: at(monday, '02:00'), allowWarnings: true }).expect(201);
    const d = await day();
    expect(d).toMatchObject({ previousPlanned: true, people: 0, plannedMinutes: 0 });
    expect(d.coverage.slice(0, 4)).toEqual([1, 1, 0, 0]);
  });

  describe('geçen haftayı kopyala', () => {
    const body = (extra: object = {}) => ({ branchId: A.branchId, fromWeek: week, weekStart: addDays(week, 7), mode: 'ADD', ...extra });

    it('önizleme: kaynak haftanın vardiyaları, şablon kaydetmeden', async () => {
      const plan = (await api(mgr).post('/shift-templates/copy-week/preview').send(body()).expect(200)).body;
      expect(plan.templateId).toBeNull();
      expect(plan.fromWeek).toBe(week);
      expect(plan.counts).toMatchObject({ shifts: 7, openShifts: 0 });
      const templates = (await api(mgr).get('/shift-templates').query({ branchId: A.branchId }).expect(200)).body;
      expect(templates).toHaveLength(0);
    });

    it('uygular; ikinci kez eklerken aynı vardiyalar atlanır', async () => {
      const res = (await api(mgr).post('/shift-templates/copy-week/apply').send(body()).expect(200)).body;
      expect(res).toMatchObject({ applied: true });
      const next = addDays(week, 7);
      const list = (await api(mgr).get('/shifts').query({ branchId: A.branchId, from: at(next, '00:00'), to: at(addDays(next, 7), '00:00') }).expect(200)).body;
      expect(list).toHaveLength(7);
      expect(list.filter((x: any) => x.membershipId === ayse.membershipId)).toHaveLength(6);
      const again = (await api(mgr).post('/shift-templates/copy-week/preview').send(body()).expect(200)).body;
      expect(again.counts.shifts).toBe(0);
      expect(again.items.every((i: any) => i.action === 'SKIP')).toBe(true);
    });

    it('kendi üzerine, boş haftadan ve geçmişe kopyalanmaz', async () => {
      await api(mgr).post('/shift-templates/copy-week/preview').send(body({ weekStart: week })).expect(400);
      const empty = await api(mgr).post('/shift-templates/copy-week/preview').send(body({ fromWeek: addDays(week, 21) })).expect(400);
      expect(empty.body.message).toBe('Kopyalanacak haftada vardiya yok.');
      await api(mgr).post('/shift-templates/copy-week/preview').send(body({ weekStart: addDays(thisMonday, -7) })).expect(400);
    });

    it('personel kopyalayamaz, başka hesap şubeyi bulamaz', async () => {
      await api(ayse).post('/shift-templates/copy-week/preview').send(body()).expect(403);
      await api(B, B).post('/shift-templates/copy-week/preview').send(body()).expect(404);
    });
  });
});
