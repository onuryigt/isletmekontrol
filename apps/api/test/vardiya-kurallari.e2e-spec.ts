/**
 * Vardiya kuralları: istasyon dışı uyarısı ve haftalık sınırda engel kipi,
 * geçmişten hazır vardiya önerisi, eski önerinin yeniden taslağa açılması.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, isoWeekday, localParts } from '../src/workforce/availability';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}
const today = localParts(new Date(), 'Europe/Istanbul').day;
/** Bugünden en az `after` gün sonraki ilk pazartesi; her test kendi haftasını kullanır. */
const mondayAfter = (after: number) => {
  const d = addDays(today, after);
  return addDays(d, (8 - isoWeekday(d)) % 7);
};
const ist = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`).toISOString();
const span = (day: string, from: string, to: string, endDay = day) => ({ startsAt: ist(day, from), endsAt: ist(endDay, to) });

describe('vardiya kuralları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let kmgr: Person;
  let ali: Person;
  let ece: Person;

  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, branchId: string, name: string): Promise<Person> {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kural'), roleId: role.id, units: [{ branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const shift = (who: Person, s: object, extra: object = {}) => api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: who.membershipId, ...s, ...extra });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kural Kafe');
    B = await signup(app, 'Başka Kural Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', A.branchId, 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', kadikoyId, 'Müdür Kadıköy');
    ali = await invite('Personel', A.branchId, 'Ali Merkez');
    ece = await invite('Personel', A.branchId, 'Ece Merkez');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('istasyon dışı vardiya', () => {
    let bar: string;
    let kasa: string;
    const week = mondayAfter(14);

    beforeAll(async () => {
      bar = (await api(A).post('/planning/stations').send({ businessId: A.businessId, name: 'Bar' }).expect(201)).body.id;
      kasa = (await api(A).post('/planning/stations').send({ businessId: A.businessId, name: 'Kasa' }).expect(201)).body.id;
      await api(mgr).put(`/planning/limits/people/${ali.membershipId}`).send({ stationIds: [bar] }).expect(200);
    });

    it('kişinin istasyonları dışına yazılan vardiya uyarır, onayla yazılır; istasyonsuz ve kendi istasyonundaki sorulmaz', async () => {
      await shift(ali, span(week, '09:00', '12:00')).expect(201);
      await shift(ali, span(week, '13:00', '15:00'), { stationId: bar }).expect(201);
      const day = addDays(week, 2);
      const check = await api(mgr).post('/shifts/check').send({ branchId: A.branchId, membershipId: ali.membershipId, ...span(day, '09:00', '12:00'), stationId: kasa }).expect(200);
      expect(check.body).toMatchObject({ blocked: false, needsConfirmation: true });
      expect(check.body.issues).toEqual([{ kind: 'STATION', severity: 'WARN', message: 'Ali Merkez şu istasyonlarda çalışıyor: Bar.' }]);
      const warned = await shift(ali, span(day, '09:00', '12:00'), { stationId: kasa }).expect(409);
      expect(warned.body).toMatchObject({ code: 'SHIFT_WARNING', issues: [{ kind: 'STATION' }] });
      const forced = await shift(ali, span(day, '09:00', '12:00'), { stationId: kasa, allowWarnings: true }).expect(201);
      expect(forced.body.warnings.map((w: any) => w.kind)).toEqual(['STATION']);
      // Sınırı olmayan kişi her istasyona yazılır.
      await shift(ece, span(day, '09:00', '12:00'), { stationId: kasa }).expect(201);
      // Yalnız not değişirken sorulmaz; istasyon değişince sorulur.
      await api(mgr).patch(`/shifts/${forced.body.id}`).send({ note: 'Yoğun gün' }).expect(200);
      await api(mgr).patch(`/shifts/${forced.body.id}`).send({ stationId: bar }).expect(200);
      expect((await api(mgr).patch(`/shifts/${forced.body.id}`).send({ stationId: kasa }).expect(409)).body.code).toBe('SHIFT_WARNING');
      await api(mgr).patch(`/shifts/${forced.body.id}`).send({ stationId: kasa, allowWarnings: true }).expect(200);
      // Bilinmeyen istasyon uyarı değil hatadır.
      await shift(ali, span(addDays(week, 4), '09:00', '12:00'), { stationId: '11111111-2222-4333-8444-555555555555' }).expect(400);
    });

    it('taslakta aynı uyarı görünür', async () => {
      const s = span(addDays(week, 3), '09:00', '12:00');
      const made = await api(mgr).post('/shift-drafts').send({ branchId: A.branchId, membershipId: ali.membershipId, ...s, stationId: kasa }).expect(201);
      expect(made.body.warnings.map((w: any) => w.kind)).toEqual(['STATION']);
      const list = await api(mgr).get('/shift-drafts').query({ branchId: A.branchId, from: s.startsAt, to: s.endsAt, withIssues: 'true' }).expect(200);
      expect(list.body[0].issues.map((i: any) => i.kind)).toEqual(['STATION']);
      await api(mgr).delete(`/shift-drafts/${made.body.id}`).expect(200);
    });
  });

  describe('haftalık sınırda engel kipi', () => {
    const rules = (extra: object = {}) =>
      api(A).put('/planning/rules').send({ businessId: A.businessId, minRestHours: 0, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN', ...extra });
    const week = mondayAfter(28);

    beforeAll(async () => {
      await api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 600, weeklyRestDay: 7 }).expect(200);
    });
    afterAll(async () => {
      await rules({ minRestHours: 11, weeklyMode: 'WARN' }).expect(200);
      await api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 2700, weeklyRestDay: 7 }).expect(200);
    });

    it('varsayılan uyarıdır; engel açılınca onayla da yazılmaz, eski ekranın kaydı kipi değiştirmez', async () => {
      expect((await api(A).get(`/planning/rules?businessId=${A.businessId}`).expect(200)).body).toMatchObject({ weeklyMode: 'WARN', defaults: { weeklyMode: 'WARN' } });
      expect((await rules().expect(200)).body.weeklyMode).toBe('WARN');
      const first = (await shift(ali, span(week, '09:00', '17:00')).expect(201)).body;
      expect((await shift(ali, span(addDays(week, 1), '09:00', '13:00')).expect(409)).body.code).toBe('SHIFT_WARNING');

      expect((await rules({ weeklyMode: 'BLOCK' }).expect(200)).body.weeklyMode).toBe('BLOCK');
      expect((await rules().expect(200)).body.weeklyMode).toBe('BLOCK');
      await rules({ weeklyMode: 'YOK' }).expect(400);
      const blocked = await shift(ali, span(addDays(week, 1), '09:00', '13:00'), { allowWarnings: true }).expect(409);
      expect(blocked.body.code).toBe('SHIFT_CONFLICT');
      expect(blocked.body.issues).toEqual([expect.objectContaining({ kind: 'WEEKLY_HOURS', severity: 'BLOCK', plannedMinutes: 720, limitMinutes: 600, limitSource: 'BUSINESS' })]);
      expect(blocked.body.message).toBe('Ali Merkez bu vardiyayla o hafta 12 saat planlanmış oluyor; haftada en fazla 10 saat yazılabilir.');
      await shift(ali, span(addDays(week, 1), '09:00', '11:00')).expect(201);
      const draft = await api(mgr).post('/shift-drafts').send({ branchId: A.branchId, membershipId: ali.membershipId, ...span(addDays(week, 2), '09:00', '13:00') }).expect(409);
      expect(draft.body.code).toBe('SHIFT_CONFLICT');

      // Sınırı zaten aşmış haftada vardiya kısaltılabilir ve notu yazılabilir, uzatılamaz.
      await api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 300, weeklyRestDay: 7 }).expect(200);
      await api(mgr).patch(`/shifts/${first.id}`).send({ note: 'Açılış' }).expect(200);
      await api(mgr).patch(`/shifts/${first.id}`).send({ endsAt: ist(week, '18:00'), allowWarnings: true }).expect(409);
      await api(mgr).patch(`/shifts/${first.id}`).send({ endsAt: ist(week, '15:00'), allowWarnings: true }).expect(200);
      await api(A).put('/timesheet/settings').send({ businessId: A.businessId, dailyLimitMinutes: null, weeklyLimitMinutes: 600, weeklyRestDay: 7 }).expect(200);
    });

    it('açık vardiya, devir ve şablon da engelden geçemez', async () => {
      const w = addDays(week, 7);
      await rules({ weeklyMode: 'BLOCK' }).expect(200);
      await shift(ece, span(w, '09:00', '17:00')).expect(201);
      const open = await api(mgr).post('/open-shifts').send({ branchId: A.branchId, ...span(addDays(w, 1), '09:00', '14:00') }).expect(201);
      await api(ece).post(`/open-shifts/${open.body.id}/apply`).send({}).expect(201);
      const detail = await api(mgr).get(`/open-shifts?branchId=${A.branchId}`).expect(200);
      const waiting = detail.body.find((o: any) => o.id === open.body.id).applications[0];
      expect(waiting.conflict).toContain('haftada en fazla 10 saat yazılabilir');
      const select = await api(mgr).post(`/open-shifts/${open.body.id}/select`).send({ applicationId: waiting.id }).expect(409);
      expect(select.body.message).toContain('haftada en fazla 10 saat yazılabilir');

      const mine = (await shift(ali, span(addDays(w, 2), '09:00', '14:00')).expect(201)).body;
      const handover = await api(ali).post('/shift-requests').send({ type: 'HANDOVER', shiftId: mine.id, targetMembershipId: ece.membershipId }).expect(201);
      await api(ece).post(`/shift-requests/${handover.body.id}/respond`).send({ accept: true }).expect((r) => expect([200, 201]).toContain(r.status));
      const decided = await api(mgr).post(`/shift-requests/${handover.body.id}/decide`).send({ decision: 'APPROVED' }).expect(409);
      expect(decided.body.message).toContain('Ece Merkez bu vardiyayla o hafta 13 saat planlanmış oluyor');

      const copy = await api(mgr).post('/shift-templates/copy-week/preview').send({ branchId: A.branchId, fromWeek: w, weekStart: addDays(w, 7), mode: 'ADD' });
      expect([200, 201]).toContain(copy.status);
      expect(copy.body.items.every((i: any) => i.action === 'SHIFT')).toBe(true);
      await shift(ece, span(addDays(w, 9), '09:00', '14:00')).expect(201);
      const again = await api(mgr).post('/shift-templates/copy-week/preview').send({ branchId: A.branchId, fromWeek: w, weekStart: addDays(w, 7), mode: 'ADD' });
      const item = again.body.items.find((i: any) => i.membershipId === ece.membershipId);
      expect(item).toMatchObject({ action: 'OPEN' });
      expect(item.reason).toContain('haftada en fazla 10 saat yazılabilir');
    });
  });

  describe('geçmişten hazır vardiya önerisi', () => {
    /** Geçmişe elle yazılmış vardiyalar (ekran geçmişe de vardiya yazdırır). */
    const past = (branchId: string, who: Person, daysAgo: number, from: string, to: string) => {
      const d = addDays(today, -daysAgo);
      return db.query(
        `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, ($4::timestamptz AT TIME ZONE 'UTC'), ($5::timestamptz AT TIME ZONE 'UTC'), (SELECT user_id FROM memberships WHERE id = $3), now(), now())`,
        [A.accountId, branchId, who.membershipId, ist(d, from), ist(to < from ? addDays(d, 1) : d, to)],
      );
    };
    const suggested = (p: { token: string }, account = A) => api(p, account).get(`/planning/quick-shifts/suggestions?businessId=${A.businessId}`);

    it('son 8 haftanın en sık saatleri, tanımlı olanlar çıkarılarak ve yetkili şubelerden gelir', async () => {
      for (const d of [2, 3, 4, 5]) await past(A.branchId, ali, d, '09:00', '17:00');
      for (const d of [6, 7, 8]) await past(A.branchId, ali, d, '18:00', '02:00');
      for (const d of [9, 10]) await past(kadikoyId, kmgr, d, '07:00', '15:00');
      await past(A.branchId, ali, 12, '11:15', '13:45');
      for (const d of [60, 61, 62, 63, 64]) await past(A.branchId, ali, d, '05:00', '06:00');

      const all = (await suggested(A).expect(200)).body;
      expect(all).toMatchObject({ weeks: 8, since: addDays(today, -56) });
      expect(all.items).toEqual([
        { startMinute: 540, endMinute: 1020, start: '09:00', end: '17:00', overnight: false, durationMinutes: 480, count: 4 },
        { startMinute: 1080, endMinute: 120, start: '18:00', end: '02:00', overnight: true, durationMinutes: 480, count: 3 },
        { startMinute: 420, endMinute: 900, start: '07:00', end: '15:00', overnight: false, durationMinutes: 480, count: 2 },
      ]);
      const quick = await api(A).post('/planning/quick-shifts').send({ businessId: A.businessId, name: 'Gündüz', startMinute: 540, endMinute: 1020 }).expect(201);
      // Merkezin müdürü Kadıköy'ün saatlerini görmez.
      expect((await suggested(mgr).expect(200)).body.items.map((i: any) => i.start)).toEqual(['18:00']);
      await api(A).post(`/planning/quick-shifts/${quick.body.id}/archive`).expect(200);
      expect((await suggested(mgr).expect(200)).body.items.map((i: any) => i.start)).toEqual(['09:00', '18:00']);
    });

    it('personel açamaz; başka hesap boş alır', async () => {
      await suggested(ali).expect(403);
      expect((await suggested(B, B).expect(200)).body.items).toEqual([]);
      await api(A).get('/planning/quick-shifts/suggestions').expect(400);
    });
  });
});
